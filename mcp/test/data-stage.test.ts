import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { connectServer, startGame, tool, type TestGame } from "./game.ts";

let game: TestGame | undefined;
let client: Client | undefined;

async function start(fresh: boolean): Promise<Client> {
  await client?.close();
  await game?.stop();
  game = await startGame("data-stage", { fresh });
  client = (await connectServer(game)).client;
  return client;
}

after(async () => {
  await client?.close();
  await game?.stop();
});

const gearTime = (c: Client) => tool(c, "lua", { code: 'prototypes.recipe["iron-gear-wheel"].energy' });

describe("the data stage", () => {
  it("applies a prototype change when the game is started again, and says it is in force", async () => {
    let c = await start(true);
    assert.equal(await gearTime(c), 0.5);
    const set = await tool(c, "data_stage", { action: "set", name: "fast-gears", code: 'local closes = "]]" data.raw["recipe"]["iron-gear-wheel"].energy_required = 0.125' });
    assert.deepEqual(set.written.map((x: { name: string }) => x.name), ["fast-gears"]);
    const before = await tool(c, "data_stage", { action: "list" });
    assert.deepEqual(before.in_force, []);
    c = await start(false);
    assert.equal(await gearTime(c), 0.125);
    const now = await tool(c, "data_stage", { action: "list" });
    assert.deepEqual(now.in_force, ["fast-gears"]);
  });

  let stopped: TestGame;
  it("stops the game's start with the name of a change that fails", async () => {
    await tool(client!, "data_stage", { action: "set", name: "broken", code: 'error("this change fails")' });
    await client!.close();
    await game!.stop();
    stopped = game!;
    client = undefined;
    game = undefined;
    await assert.rejects(startGame("data-stage", { fresh: false }), /Live Link change broken: .*this change fails/s);
  });

  it("edits the changes while the game is stopped, and starts as before once they are removed", async () => {
    const offline = (await connectServer(stopped)).client;
    const listed = await tool(offline, "data_stage", { action: "list" });
    assert.deepEqual(listed.written.map((x: { name: string }) => x.name), ["fast-gears", "broken"]);
    assert.match(listed.in_force, /^unknown: no answer from the game/);
    await tool(offline, "data_stage", { action: "remove", name: "broken" });
    await offline.close();
    let c = await start(false);
    assert.equal(await gearTime(c), 0.125);
    await tool(c, "data_stage", { action: "remove", name: "fast-gears" });
    c = await start(false);
    assert.equal(await gearTime(c), 0.5);
    assert.deepEqual((await tool(c, "data_stage", { action: "list" })).in_force, []);
  });
});
