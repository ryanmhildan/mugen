import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { childEnv } from "./providers/cli.ts";

// The system's own folder dialog, for the web app in a browser (the desktop
// app asks Electron instead). The server runs on the user's machine, so the
// dialog opens on their screen.

// Windows: the modern folder dialog (IFileOpenDialog with FOS_PICKFOLDERS),
// through PowerShell. The start folder comes in MUGEN_DIALOG_START.
const WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MugenFolderDialog {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialog {}
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileDialog {
    [PreserveSig] int Show(IntPtr parent);
    void SetFileTypes(uint count, IntPtr types);
    void SetFileTypeIndex(uint index);
    void GetFileTypeIndex(out uint index);
    void Advise(IntPtr events, out uint cookie);
    void Unadvise(uint cookie);
    void SetOptions(uint options);
    void GetOptions(out uint options);
    void SetDefaultFolder(IShellItem item);
    void SetFolder(IShellItem item);
    void GetFolder(out IShellItem item);
    void GetCurrentSelection(out IShellItem item);
    void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
    void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void GetResult(out IShellItem item);
  }
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(IntPtr bc, ref Guid bhid, ref Guid riid, out IntPtr ppv);
    void GetParent(out IShellItem parent);
    void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr bc, ref Guid riid, out IShellItem item);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();

  public static string Pick(string start) {
    var dialog = (IFileDialog)new FileOpenDialog();
    uint options;
    dialog.GetOptions(out options);
    // FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM
    dialog.SetOptions(options | 0x20 | 0x40);
    dialog.SetTitle("Choose a project folder");
    if (!String.IsNullOrEmpty(start)) {
      try {
        var iid = typeof(IShellItem).GUID;
        IShellItem folder;
        SHCreateItemFromParsingName(start, IntPtr.Zero, ref iid, out folder);
        dialog.SetFolder(folder);
      } catch { }
    }
    // In front of the browser the user clicked in.
    if (dialog.Show(GetForegroundWindow()) != 0) return null;
    IShellItem result;
    dialog.GetResult(out result);
    string path;
    // SIGDN_FILESYSPATH
    result.GetDisplayName(0x80058000, out path);
    return path;
  }
}
'@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$picked = [MugenFolderDialog]::Pick($env:MUGEN_DIALOG_START)
if ($picked) { [Console]::Out.Write($picked) }
`;

interface Command {
  bin: string;
  args: string[];
}

export const WINDOWS_DIALOG_SCRIPT = WINDOWS_SCRIPT;

/** How to show a folder dialog on this platform, best first. */
export function folderDialogCommands(platform: NodeJS.Platform, start: string | undefined): Command[] {
  if (platform === "win32") {
    const encoded = Buffer.from(WINDOWS_SCRIPT, "utf16le").toString("base64");
    return [{ bin: "powershell.exe", args: ["-NoProfile", "-STA", "-NonInteractive", "-EncodedCommand", encoded] }];
  }
  if (platform === "darwin") {
    const at = start ? ` default location (POSIX file ${JSON.stringify(start)})` : "";
    return [{ bin: "osascript", args: ["-e", `POSIX path of (choose folder with prompt "Choose a project folder"${at})`] }];
  }
  const dir = start ? `${start.replace(/\/+$/, "")}/` : "";
  return [
    { bin: "zenity", args: ["--file-selection", "--directory", "--title=Choose a project folder", ...(dir ? [`--filename=${dir}`] : [])] },
    { bin: "kdialog", args: ["--getexistingdirectory", start || ".", "--title", "Choose a project folder"] },
  ];
}

const run = (command: Command, start: string | undefined) =>
  new Promise<{ ok: boolean; stdout: string; stderr: string; notFound: boolean }>((resolve) => {
    execFile(
      command.bin,
      command.args,
      // The user may take a while to choose; an hour is the most a dialog waits.
      { timeout: 3_600_000, env: { ...childEnv(), MUGEN_DIALOG_START: start ?? "" }, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout: String(stdout),
          stderr: String(stderr),
          notFound: (error as NodeJS.ErrnoException | null)?.code === "ENOENT",
        });
      },
    );
  });

/**
 * Shows the system's folder dialog and returns the chosen folder, or null
 * when the user cancels. Throws when this system has no dialog Mugen can use.
 */
export async function chooseFolderNative(start?: string): Promise<string | null> {
  const from = start && existsSync(start) && statSync(start).isDirectory() ? start : undefined;
  for (const command of folderDialogCommands(process.platform, from)) {
    const result = await run(command, from);
    if (result.notFound) continue;
    const path = result.stdout.trim();
    // On Windows a cancel ends cleanly with no output; an error is a failure.
    if (process.platform === "win32" && !result.ok) {
      throw new Error(`The folder dialog failed: ${result.stderr.trim().split(/\r?\n/)[0] || "unknown error"}`);
    }
    // zenity, kdialog and osascript exit with an error when cancelled.
    if (!path) return null;
    return process.platform === "win32" ? path : path.replace(/(.)\/+$/, "$1");
  }
  throw new Error("No folder dialog was found on this system. Install zenity or kdialog, or type the path.");
}
