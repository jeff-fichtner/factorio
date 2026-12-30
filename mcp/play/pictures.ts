import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { promisify } from "node:util";
import { GameError, type Link } from "../src/link.ts";
import type { OwnGame } from "../src/own-game.ts";
import { settledFile } from "../src/settled-file.ts";
import { Player } from "./player.ts";

/**
 * Takes pictures of a game that was played without a window, from copies of its saves, which are thrown away afterwards:
 *   node play/pictures.ts <folder with the saves> <list of pictures, JSON> <folder to write to>
 */

/** One picture: the save it is taken in, the middle of it on the map, and how many tiles it is across. */
export interface Picture {
  name: string;
  save: string;
  x: number;
  y: number;
  across: number;
  /** For ground nobody looks at while a fair run is on: that it is refused is what is wanted. */
  refused?: boolean;
}

const SIZE = { x: 1600, y: 900 };
const PIXELS_A_TILE = 32;
const NOON = 0;

/** Takes the pictures, opening a window for each save in turn, and answers what came of each. */
export async function takePictures(game: OwnGame, link: Link, data: string, saves: string, pictures: Picture[], to: string): Promise<{ failed: number }> {
  let failed = 0;
  mkdirSync(to, { recursive: true });
  for (const save of new Set(pictures.map((p) => p.save))) {
    // Under a name no save of the game's own has.
    const { name: copy } = game.copyIn(join(saves, `${save}.zip`), `${save}-${randomUUID()}`);
    try {
      const { seconds } = await game.start(copy, true);
      console.log(`${save}: open after ${seconds} s`);
      for (const picture of pictures.filter((p) => p.save === save)) {
        const came = await take(link, data, picture, to);
        console.log(`  ${picture.name}: ${came.says}`);
        failed += came.good ? 0 : 1;
      }
    } finally {
      const stopped = await game.stop({ discard: true });
      console.log(`  closed; the player's own files changed meanwhile: ${JSON.stringify(stopped.players_files_changed ?? stopped.note)}`);
      rmSync(join(data, "saves", `${copy}.zip`));
    }
  }
  return { failed };
}

async function take(link: Link, data: string, { name, x, y, across, refused }: Picture, to: string): Promise<{ good: boolean; says: string }> {
  const drawn = join(data, "script-output", "live-link", `${name}.png`);
  rmSync(drawn, { force: true });
  try {
    await link.request("screenshot", { name, position: { x, y }, resolution: SIZE, zoom: SIZE.x / PIXELS_A_TILE / across, daytime: NOON });
  } catch (error) {
    if (!(error instanceof GameError)) {
      throw error;
    }
    return { good: refused === true && error.message.includes("nobody looks at"), says: error.message };
  }
  await settledFile(drawn, 30_000);
  const file = resolve(to, `${name}.jpg`);
  await toJpeg(drawn, file);
  return { good: refused !== true, says: refused === true ? `drawn, and it was to be refused: ${file}` : file };
}

/** Writes a picture anew as a JPEG, which is a tenth of the size. */
async function toJpeg(from: string, to: string): Promise<void> {
  const write = "Add-Type -AssemblyName System.Drawing; $picture = [Drawing.Image]::FromFile($env:PICTURE_FROM); $quality = New-Object Drawing.Imaging.EncoderParameters 1; "
    + "$quality.Param[0] = New-Object Drawing.Imaging.EncoderParameter ([Drawing.Imaging.Encoder]::Quality), ([long]88); "
    + "$picture.Save($env:PICTURE_TO, ([Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'), $quality)";
  await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference = 'Stop'; ${write}`], { windowsHide: true, env: { ...process.env, PICTURE_FROM: from, PICTURE_TO: to } });
}

if (basename(process.argv[1] ?? "") === "pictures.ts") {
  const [saves, list, to] = process.argv.slice(2);
  if (saves === undefined || list === undefined || to === undefined) {
    throw new Error("say where the saves are, which file lists the pictures, and where to write them");
  }
  const player = new Player();
  try {
    const { failed } = await takePictures(player.game, player.link, player.data, saves, JSON.parse(readFileSync(list, "utf8")) as Picture[], to);
    console.log(`the most memory the last one took, and the least that was free: ${await settledFile(join(player.data, "watched.json"), 10_000)}`);
    process.exitCode = failed === 0 ? 0 : 1;
  } finally {
    player.link.close();
  }
}
