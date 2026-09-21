import path from "node:path";
import { fileURLToPath } from "node:url";

export const localDir = path.resolve(process.env.LOCAL_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".local"));
export const testMode = process.env.NODE_ENV === "test" && Boolean(process.env.LOCAL_DATA_DIR);
export { defaultModel } from "../public/image-models.js";
export const welcomePoints = Number(process.env.INIT_FREE_QUOTA || 100);
if (!Number.isSafeInteger(welcomePoints) || welcomePoints < 0) throw new Error("INIT_FREE_QUOTA 必须是非负整数");
