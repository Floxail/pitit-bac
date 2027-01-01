// The game master keeps its role across a page refresh, but hands it over
// if it does not come back within the grace period.
import assert from "assert";
import { Game } from "../src/game.js";

const server = { send_message() {}, increment_statistic() {} };

function new_game(state) {
  const game = new Game("testslug", server);
  game.MASTER_RECONNECTION_GRACE = 0.05;
  game.join({}, "mj", "MJ");
  game.join({}, "alice", "Alice");
  game.state = state;
  game.current_round = 1;
  game.rounds = { 1: { letter: "F", answers: {}, votes: {} } };
  return game;
}

// Refresh in CONFIG (player is deleted on leave) and mid-game.
for (const state of ["CONFIG", "ROUND_VOTES"]) {
  const game = new_game(state);
  assert.strictEqual(game.master_player_uuid, "mj");
  game.left("mj");
  assert.strictEqual(game.master_player_uuid, "mj", `${state}: master kept right after leaving`);
  game.join({}, "mj", "MJ");
  assert.strictEqual(game.master_player_uuid, "mj", `${state}: master back after refresh`);
  assert.strictEqual(game.players.mj.master, true);
  setTimeout(() => assert.strictEqual(game.master_player_uuid, "mj", `${state}: still master after the grace period`), 100);
}

// Master gone for good: someone else takes over.
const game = new_game("ROUND_VOTES");
game.left("mj");
setTimeout(() => {
  assert.strictEqual(game.master_player_uuid, "alice", "master handed over after the grace period");
  console.log("ok: game master survives a refresh");
}, 100);
