import crypto from "crypto";

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import { v4 as uuidv4 } from "uuid";
import { server as WebSocketServer } from "websocket";

import { Munin } from "munin-http";

import { Game } from "./game.js";
import { log_info, log_err, log_debug } from "./logging.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATISTICS_FILE = path.join(__dirname, "../data/statistics.json");

export default class GameServer {
    constructor(http_server) {
        this.http_server = http_server;

        this.runtime_server_identifier = crypto.randomBytes(16).toString("hex");

        this.running_games = {};
        this.clients = {};
        this.clients_secrets = {};
        this.uuid_to_game = {};

        this.clients_logged_out_at = {};
        this.client_forget_threshold = 1000 * 60 * 60 * 2;

        this.setup_munin();

        try {
          this.statistics = JSON.parse(fs.readFileSync(STATISTICS_FILE, "utf8"));
        }
        catch (e) {
          this.statistics = {};
        }
    }

    setup_munin() {
      this.munin = new Munin(this.http_server, "/munin");

      this.munin.add_source("running_games", {
        "config": {
          "graph_title": "Running games",
          "graph_info": "A view on currently running games and players.",
          "graph_vlabel": "Games",
          "graph_category": "pitit_bac"
        },
        "data": {
          "games": {
            "label": "Games",
            "warning": 400,
            "critical": 1000,
            "value": () => Object.keys(this.running_games).length
          },
          "active_games": {
            "label": "Active games",
            "value": () => Object.values(this.running_games).filter(game => game.state !== "CONFIG" && game.pending_deletion_task === null).length
          }
        }
      });

      this.munin.add_source("clients", {
        "config": {
          "graph_title": "Connected clients",
          "graph_info": "Number of players with an active connection to the websockets server.",
          "graph_vlabel": "Clients",
          "graph_category": "pitit_bac"
        },
        "data": {
          "clients": {
            "label": "Connected clients",
            "warning": 1000,
            "critical": 1024,
            "value": () => Object.keys(this.clients).length
          }
        }
      });

      this.munin.add_source("all_games", {
        "config": {
          "graph_title": "All games",
          "graph_info": "Number of games and players since the beginning.",
          "graph_vlabel": "Amount",
          "graph_category": "pitit_bac"
        },
        "data": {
          "games": {
            "label": "Games",
            "value": () => this.statistics["games"] || 0
          },
          "rounds": {
            "label": "Rounds",
            "value": () => this.statistics["rounds"] || 0
          },
          "players": {
            "label": "Players (non-unique)",
            "value": () => this.statistics["players"] || 0
          },
        }
      });
    }

    increment_statistic(name) {
      if (!this.statistics[name]) {
        this.statistics[name] = 1;
      }
      else {
        this.statistics[name]++;
      }

      fs.mkdir(path.dirname(STATISTICS_FILE), { recursive: true }, dir_err => {
        if (dir_err) {
          log_err("Unable to create statistics directory: " + dir_err);
          return;
        }

        fs.writeFile(STATISTICS_FILE, JSON.stringify(this.statistics), err => {
          if (err) {
            log_err("Unable to write statistics file: "+ err);
          }
        });
      });
    }

    static check_origin(origin) {
      if (!process.env.ALLOWED_ORIGIN) return true;
      return origin.toLowerCase() === process.env.ALLOWED_ORIGIN;
    }

    start() {
        this.ws_server = new WebSocketServer({
            httpServer: this.http_server,
            autoAcceptConnections: false
        });

        log_info("Websockets server started.");

        this.ws_server.on('request', request => {
            if (!GameServer.check_origin(request.origin)) {
                request.reject();
                log_err(`Connection from origin ${request.origin} rejected.`);
                return;
            }

            var connection = request.accept('pb-protocol', request.origin);

            // We send the server's runtime identifier. This allows the client to know if
            // it need to fully reload.
            this.send_message(connection, "set-server-runtime-identifier", {
              runtime_identifier: this.runtime_server_identifier
            });

            connection.on('message', message => {
                // A malformed or malicious message must never take the whole
                // server down: parse and dispatch defensively, drop on error.
                try {
                    this.handle_raw_message(connection, message);
                } catch (e) {
                    log_err("Ignoring malformed message: " + (e && e.message));
                }
            });

            connection.on('close', (reasonCode, description) => {
                // We log it out from the game, if any.
                let uuid = this.get_uuid_for_connection(connection);

                // Superseded by a newer connection (reconnection after a
                // refresh): the player is still there, don't log it out.
                if (!uuid) return;

                let game = this.uuid_to_game[uuid];

                if (game) {
                    game.left(uuid);
                }

                // We DON'T remove the client' secret to allow for reconnection
                // using the same UUID/secret.
                delete this.clients[uuid];

                this.clients_logged_out_at[uuid] = new Date().getTime();
            });
        });

        this.start_cleanup_task();
    }

    handle_raw_message(connection, message) {
                if (message.type === 'utf8') {
                    log_debug('[<-] ' + message.utf8Data);
                    let json_message = JSON.parse(message.utf8Data);
                    if (!json_message || typeof json_message !== "object") return;

                    let uuid = (typeof json_message.uuid === "string" ? json_message.uuid : "").toLowerCase().trim();
                    let slug = (typeof json_message.slug === "string" ? json_message.slug : "").toLowerCase().trim();
                    let action = (typeof json_message.action === "string" ? json_message.action : "").toLowerCase().trim();

                    if (!action) {
                        log_err("Ignoring action-less message from " + (uuid || "an unknown client") + ".");
                        return;
                    }

                    let uuid_promise = null;

                    // If the user does not have an UUID, we generate one.
                    // We also generate one if we don't know this UUID (without
                    // this, if we stay on a tab when the server restarts, we
                    // are unable to connect from this tab).
                    // If the player is not in a game, we regenerate too an
                    // uuid.
                    if (!uuid || !this.uuid_to_game[uuid]) {
                        uuid = uuidv4().toLowerCase();
                        let secret = crypto.randomBytes(16).toString("hex");

                        this.clients_secrets[uuid] = secret;

                        uuid_promise = this.send_message(connection, "set-uuid", {uuid: uuid, secret: secret});
                    }

                    // If the user is presenting an UUID and a secret, but we don't recognize it,
                    // we send a “fake” runtime identifier to force the client to reload and restart
                    // the identification process.
                    else if (json_message.secret && !this.clients_secrets[uuid]) {
                      this.send_message(connection, "set-server-runtime-identifier", {
                        runtime_identifier: crypto.randomBytes(16).toString("hex")
                      });

                      return;
                    }

                    // Else we check the secret.
                    else {
                        if ((this.clients_secrets[uuid] || "") !== (json_message.secret || "").trim()) {
                            log_err(`Client with UUID ${uuid} sent a badly authenticated message. Ignored.`);
                            log_err(`Server secret: ${this.clients_secrets[uuid] || "(empty)"}`);
                            log_err(`Client secret: ${json_message.secret || "(empty)"}`);
                            return;
                        }
                    }

                    // The latest authenticated connection wins. After a page
                    // refresh, the old socket may only be closed much later
                    // (no close frame, detected by keepalive); it must not stay
                    // associated with this UUID.
                    this.clients[uuid] = connection;

                    (uuid_promise || Promise.resolve()).then(() => {
                        if (this.clients_logged_out_at[uuid]) {
                          delete this.clients_logged_out_at[uuid];
                        }

                        this.handle_message(connection, uuid, this.running_games[slug], action, json_message);
                    }).catch(e => {
                        log_err("Error while handling a '" + action + "' message: " + (e && e.stack || e));
                    });
                }
    }

    start_cleanup_task() {
      setInterval(() => {
        let now = new Date().getTime();

        Object.keys(this.clients_logged_out_at).forEach(uuid => {
          if (now - this.clients_logged_out_at[uuid] > this.client_forget_threshold) {
            delete this.clients_secrets[uuid];
            delete this.clients_logged_out_at[uuid];
          }
        });
      }, 1000 * 60 * 20);
    }

    get_game_for_uuid(uuid) {
        return this.uuid_to_game[uuid];
    }

    get_connection_for_uuid(uuid) {
        return this.clients[uuid];
    }

    get_uuid_for_connection(connection) {
        return Object.keys(this.clients).filter(client_uuid => this.clients[client_uuid] === connection)[0];
    }

    handle_message(connection, user_uuid, game, action, message) {
        switch (action) {
            case "join-game": {
                if (!message.pseudonym) return;

                let pseudonym = message.pseudonym.toString().trim().slice(0, 40);
                if (!pseudonym) return;

                if (game) {
                    this.join_game(connection, user_uuid, pseudonym, game);
                }
                else {
                    this.create_game(connection, user_uuid, pseudonym);
                }
                break;
            }

            case "update-config":
                if (!game || !message.configuration) return;
                game.update_configuration(user_uuid, message.configuration);
                break;

            case "change-categories-mode":
                if (!game || !message.mode) return;
                game.set_categories_mode(user_uuid, message.mode);
                break;

            case "lock-game":
                if (!game) return;
                game.set_lock(user_uuid, !!message.locked);
                break;

            case "switch-master":
                if (!game || !message.master || !message.master.uuid) return;
                game.switch_master(user_uuid, message.master.uuid);
                break;

            case "kick-player":
                if (!game || !message.kick || !message.kick.uuid) return;
                game.kick_by_master(user_uuid, message.kick.uuid);
                break;

            case "start-game":
                if (!game) return;
                game.start(connection, user_uuid);
                break;

            case "send-answers":
                if (!game || !message.answers) return;
                game.receive_answers(user_uuid, message.answers);
                break;

            case "send-vote":
                if (!game || !message.vote || !message.vote.uuid || !message.vote.category) return;
                game.receive_vote(user_uuid, message.vote.category, message.vote.uuid, message.vote.vote);
                break;

            case "vote-ready":
                if (!game) return;
                game.receive_vote_ready(user_uuid);
                break;

            case "force-vote-end":
                if (!game) return;
                game.force_vote_end(user_uuid);
                break;

            case "restart":
                if (!game) return;
                game.restart(user_uuid);
                break;
        }
    }

    send_message(connection, action, message) {
        return new Promise((resolve, reject) => {
            message.action = action;

            let raw_message = JSON.stringify(message);

            connection.sendUTF(raw_message);

            log_debug('[->] ' + raw_message);
            resolve();
        });
    }

    create_game(connection, user_uuid, pseudonym) {
        let slug = crypto.randomBytes(4).toString("hex");
        log_info("Creating game with slug " + slug + " for player " + pseudonym + " (" + user_uuid + ")");

        this.send_message(connection, "set-slug", {slug: slug}).then(() => {
            let game = new Game(slug, this);
            this.running_games[slug] = game;

            this.join_game(connection, user_uuid, pseudonym, game);
        });
    }

    join_game(connection, user_uuid, pseudonym, game) {
        game.join(connection, user_uuid, pseudonym);
        this.uuid_to_game[user_uuid] = game;
    }

    delete_game(slug) {
      Object.keys(this.uuid_to_game).forEach(uuid => {
          if (this.uuid_to_game[uuid].slug === slug) {
            delete this.uuid_to_game[uuid];
          }
      });

      delete this.running_games[slug];
    }
}
