# Box Chess

A two-player chess game for two iPads, in the browser. No accounts.

Play: https://whitboxau.github.io/box-chess/

One person starts a game and sends the link. The link holds a private key, and moves are encrypted with it before they go through free public MQTT relays. Each iPad also keeps its own copy of the game.

- `state.js`: the game record, draw and win rules, and how two copies are merged
- `net.js`: encryption and the relay connections
- `engine.js`: the computer player (easy, medium, hard), run in the background by `engine-worker.js`
- `app.js`: the board and buttons

Credits: move rules by [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause), relay client by [MQTT.js](https://github.com/mqttjs/MQTT.js) (MIT), piece drawings by Colin M.L. Burnett (GPLv2+).
