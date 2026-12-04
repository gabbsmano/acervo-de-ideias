import { atender } from "../lib/servidor.js";

export default { fetch: (request) => atender("sair", request) };
