import { think } from './engine.js';
onmessage = ({ data }) => postMessage({ id: data.id, ...think(data.moves, data.level) });
