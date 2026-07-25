import { register } from "node:module";
import { pathToFileURL } from "node:url";

register("./tests/next-server-loader.mjs", pathToFileURL("./"));
