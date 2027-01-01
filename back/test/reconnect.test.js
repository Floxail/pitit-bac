// Page refresh: the player rejoins on a new socket while the old one is not
// closed yet. It must stay one single, online player on the new connection,
// and the late close of the old socket must not log it out.
import assert from "assert";
import { Game } from "../src/game.js";
import GameServer from "../src/server.js";

const old_conn = { id: "old" }, new_conn = { id: "new" };
const sent = [];
const server = {
  send_message(conn, action) { sent.push([conn, action]); return Promise.resolve(); },
  increment_statistic() {},
  clients: {},
  clients_secrets: { bob: "s3cret" },
  clients_logged_out_at: {},
  uuid_to_game: {},
  running_games: {},
  handle_message() {},
  get_uuid_for_connection: GameServer.prototype.get_uuid_for_connection,
};
const raw = (conn, msg) => GameServer.prototype.handle_raw_message.call(server, conn, { type: "utf8", utf8Data: JSON.stringify(msg) });

const game = new Game("testslug", server);
server.uuid_to_game.bob = game;
server.running_games.testslug = game;
game.state = "ROUND_ANSWERS";
game.current_round = 1;
game.rounds = { 1: { letter: "F", answers: {}, votes: {} } };

// First connection.
raw(old_conn, { action: "ping", uuid: "bob", secret: "s3cret", slug: "testslug" });
game.join(old_conn, "bob", "Bob");
game.locked = true; // master locked the game meanwhile

// Refresh: new socket authenticates before the old one is closed.
raw(new_conn, { action: "join-game", uuid: "bob", secret: "s3cret", slug: "testslug" });
game.join(new_conn, "bob", "Bob");

assert.strictEqual(server.clients.bob, new_conn, "latest connection must own the UUID");
assert.strictEqual(server.get_uuid_for_connection(old_conn), undefined, "late close of the old socket must not resolve to the player");
assert.ok(!sent.some(([c, a]) => c === new_conn && a === "kick"), "a refreshing player must not be kicked from a locked game");
assert.strictEqual(Object.keys(game.players).length, 1, "no duplicate player");
assert.strictEqual(game.players.bob.connection, new_conn);
assert.strictEqual(game.players.bob.online, true);

console.log("ok: refresh reconnection keeps a single online player");
