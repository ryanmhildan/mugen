import { execFile } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { childEnv } from "./providers/cli.ts";

// The system's trash, for files deleted from the Files panel, so a delete can
// be undone from the Recycle Bin, the Trash or the file manager.

/** This system has no trash Mugen can use; the caller may offer to delete for good. */
export class NoTrash extends Error {
  constructor() {
    super("There's no trash Mugen can use on this system.");
  }
}

// Windows: SHFileOperation with FOF_ALLOWUNDO sends it to the Recycle Bin,
// without dialogs (no confirmation, progress or error UI). The path comes in
// MUGEN_TRASH; the result code goes to stdout.
const WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class MugenTrash {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct SHFILEOPSTRUCT {
    public IntPtr hwnd;
    public uint wFunc;
    public string pFrom;
    public string pTo;
    public ushort fFlags;
    [MarshalAs(UnmanagedType.Bool)] public bool fAnyOperationsAborted;
    public IntPtr hNameMappings;
    public string lpszProgressTitle;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHFileOperation(ref SHFILEOPSTRUCT op);

  public static int Recycle(string path) {
    var op = new SHFILEOPSTRUCT();
    // FO_DELETE; pFrom is a list that ends with two NULs.
    op.wFunc = 3;
    op.pFrom = path + "\0";
    // FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT | FOF_NOCONFIRMMKDIR
    op.fFlags = 0x0040 | 0x0010 | 0x0400 | 0x0004 | 0x0200;
    int code = SHFileOperation(ref op);
    return code != 0 ? code : (op.fAnyOperationsAborted ? -1 : 0);
  }
}
'@
[Console]::Out.Write([MugenTrash]::Recycle($env:MUGEN_TRASH))
`;

export const WINDOWS_TRASH_SCRIPT = WINDOWS_SCRIPT;

interface Command {
  bin: string;
  args: string[];
}

/** How to move `path` to the trash on this platform, best first. */
export function trashCommands(platform: NodeJS.Platform, path: string): Command[] {
  if (platform === "win32") {
    const encoded = Buffer.from(WINDOWS_SCRIPT, "utf16le").toString("base64");
    return [{ bin: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded] }];
  }
  if (platform === "darwin") {
    // macOS 15 has a trash command; before that, Finder does it.
    const finder = {
      bin: "osascript",
      args: ["-e", "on run argv", "-e", 'tell application "Finder" to delete (POSIX file (item 1 of argv) as alias)', "-e", "end run", path],
    };
    return existsSync("/usr/bin/trash") ? [{ bin: "/usr/bin/trash", args: [path] }, finder] : [finder];
  }
  return [
    { bin: "gio", args: ["trash", "--", path] },
    { bin: "kioclient6", args: ["move", path, "trash:/"] },
    { bin: "kioclient5", args: ["move", path, "trash:/"] },
    { bin: "trash-put", args: ["--", path] },
  ];
}

const run = (command: Command, path: string) =>
  new Promise<{ ok: boolean; stdout: string; stderr: string; notFound: boolean }>((resolve) => {
    execFile(
      command.bin,
      command.args,
      { timeout: 60_000, windowsHide: true, env: { ...childEnv(), MUGEN_TRASH: path }, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) =>
        resolve({
          ok: !error,
          stdout: String(stdout),
          stderr: String(stderr),
          notFound: (error as NodeJS.ErrnoException | null)?.code === "ENOENT",
        }),
    );
  });

/** Moves a file or folder (by its full path) to the trash. Throws NoTrash when there is none to use. */
export async function moveToTrash(path: string): Promise<void> {
  for (const command of trashCommands(process.platform, path)) {
    const result = await run(command, path);
    if (result.notFound) continue;
    const code = process.platform === "win32" ? result.stdout.trim() : "0";
    if (result.ok && code === "0" && !lstatSync(path, { throwIfNoEntry: false })) return;
    const why = result.stderr.trim().split(/\r?\n/)[0] || (code !== "0" ? `code ${code}` : "it is still there");
    throw new Error(`It couldn't be moved to the trash (${why}). Is it open in another program?`);
  }
  throw new NoTrash();
}
