/**
 * A steam_api64.dll with no Steam in it. The game's program cannot start without a library of that name, and calls
 * eleven functions of it. In this one each of them does nothing: starting Steam answers "no Steam client", asking to be
 * started again through Steam answers no. The game then says that Steam could not be initialized, and plays on without.
 */

const NOTHING = [0x31, 0xc0, 0xc3]; // xor eax, eax; ret
const NO_STEAM_CLIENT = [0xb8, 2, 0, 0, 0, 0xc3]; // mov eax, 2; ret
const EMPTY_CONTEXT = [0x48, 0x8d, 0x41, 0x10, 0xc3]; // lea rax, [rcx + 16]; ret: the caller's own room, which holds no interfaces

/** What each function answers, as machine code. */
const FUNCTIONS: Record<string, number[]> = {
  SteamAPI_GetHSteamUser: NOTHING,
  SteamAPI_RegisterCallResult: NOTHING,
  SteamAPI_RegisterCallback: NOTHING,
  SteamAPI_RestartAppIfNecessary: NOTHING,
  SteamAPI_RunCallbacks: NOTHING,
  SteamAPI_Shutdown: NOTHING,
  SteamAPI_UnregisterCallResult: NOTHING,
  SteamAPI_UnregisterCallback: NOTHING,
  SteamInternal_ContextInit: EMPTY_CONTEXT,
  SteamInternal_FindOrCreateUserInterface: NOTHING,
  SteamInternal_SteamAPI_Init: NO_STEAM_CLIENT,
};

export const STEAM_LIBRARY = "steam_api64.dll";

/** Where the two parts of the library lie: in the file, and once loaded. */
const CODE = { file: 0x200, loaded: 0x1000, size: 0x200 };
const NAMES = { file: 0x400, loaded: 0x2000, size: 0x400 };
const BYTES_A_FUNCTION = 16;

/** The library as a file: a 64-bit Windows library with the functions' code, the list of their names, and no imports. */
export function noSteam(): Buffer {
  const file = Buffer.alloc(NAMES.file + NAMES.size);
  writeHeaders(file);

  // Windows looks a function up by halving the list, so it is in order.
  const names = Object.keys(FUNCTIONS).sort();
  const addresses = 40;
  const nameList = addresses + 4 * names.length;
  const ordinals = nameList + 4 * names.length;
  let text = ordinals + 2 * names.length;
  const put = (value: string): number => {
    const at = text;
    text += file.write(`${value}\0`, NAMES.file + text, "latin1");
    return NAMES.loaded + at;
  };
  names.forEach((name, i) => {
    Buffer.from(FUNCTIONS[name]!).copy(file, CODE.file + BYTES_A_FUNCTION * i);
    file.writeUInt32LE(CODE.loaded + BYTES_A_FUNCTION * i, NAMES.file + addresses + 4 * i);
    file.writeUInt32LE(put(name), NAMES.file + nameList + 4 * i);
    file.writeUInt16LE(i, NAMES.file + ordinals + 2 * i);
  });
  const list = NAMES.file;
  file.writeUInt32LE(put(STEAM_LIBRARY), list + 12);
  file.writeUInt32LE(1, list + 16);
  file.writeUInt32LE(names.length, list + 20);
  file.writeUInt32LE(names.length, list + 24);
  file.writeUInt32LE(NAMES.loaded + addresses, list + 28);
  file.writeUInt32LE(NAMES.loaded + nameList, list + 32);
  file.writeUInt32LE(NAMES.loaded + ordinals, list + 36);
  file.writeUInt32LE(NAMES.loaded, OPTIONAL_HEADER + 112);
  file.writeUInt32LE(text, OPTIONAL_HEADER + 116);
  return file;
}

const PE = 0x80;
const OPTIONAL_HEADER = PE + 24;
const OPTIONAL_HEADER_SIZE = 0xf0;

function writeHeaders(file: Buffer): void {
  file.write("MZ", 0, "latin1");
  file.writeUInt32LE(PE, 0x3c);
  file.write("PE\0\0", PE, "latin1");
  file.writeUInt16LE(0x8664, PE + 4); // for 64-bit x86
  file.writeUInt16LE(2, PE + 6); // two sections
  file.writeUInt16LE(OPTIONAL_HEADER_SIZE, PE + 20);
  file.writeUInt16LE(0x2022, PE + 22); // runs, knows large addresses, is a library

  const at = OPTIONAL_HEADER;
  file.writeUInt16LE(0x20b, at); // 64-bit
  file.writeUInt32LE(CODE.size, at + 4);
  file.writeUInt32LE(NAMES.size, at + 8);
  file.writeUInt32LE(CODE.loaded, at + 20);
  file.writeBigUInt64LE(0x180000000n, at + 24); // where it would like to be loaded
  file.writeUInt32LE(0x1000, at + 32); // sections begin at whole pages
  file.writeUInt32LE(0x200, at + 36); // and at whole sectors in the file
  file.writeUInt16LE(6, at + 40); // Windows Vista and later
  file.writeUInt16LE(6, at + 48);
  file.writeUInt32LE(0x3000, at + 56); // size once loaded
  file.writeUInt32LE(0x200, at + 60); // size of the headers
  file.writeUInt16LE(2, at + 68); // a program with windows
  file.writeUInt16LE(0x100, at + 70); // its memory is not to be run as code
  file.writeBigUInt64LE(0x100000n, at + 72); // stack and heap
  file.writeBigUInt64LE(0x1000n, at + 80);
  file.writeBigUInt64LE(0x100000n, at + 88);
  file.writeBigUInt64LE(0x1000n, at + 96);
  file.writeUInt32LE(16, at + 108); // directories

  section(at + OPTIONAL_HEADER_SIZE, ".text", CODE, 0x60000020);
  section(at + OPTIONAL_HEADER_SIZE + 40, ".rdata", NAMES, 0x40000040);

  function section(at: number, name: string, part: typeof CODE, flags: number): void {
    file.write(name, at, "latin1");
    file.writeUInt32LE(part.size, at + 8);
    file.writeUInt32LE(part.loaded, at + 12);
    file.writeUInt32LE(part.size, at + 16);
    file.writeUInt32LE(part.file, at + 20);
    file.writeUInt32LE(flags, at + 36);
  }
}
