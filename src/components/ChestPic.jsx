import Sprite from "../ui/Sprite.jsx";
import { chest as chestSprite } from "../lib/forms.js";
import { seasonSprite } from "../lib/envelopeArt.js";
import { SEASONS, eventById } from "../../shared/events.js";
import { CHESTS } from "../../shared/tuning.js";

/* A chest as the satchel draws it, anywhere else it is shown (the auction
 * block, the back room's news): a plain chest of its tier, or an event's
 * present or red envelope. chestName says what it is in words. */
export const chestName = c => c.season
  ? eventById(SEASONS[c.season]?.event)?.present.name || "PRESENT"
  : `${CHESTS.names[c.tier]} CHEST`;

export default function ChestPic({ chest: c, small = false }) {
  const lunar = SEASONS[c.season]?.look === "lunar";
  return <Sprite make={() => (c.season ? seasonSprite(c.season, c.id) : chestSprite(c.tier, "candle"))}
                 dep={c.tier + (c.season || "") + c.id} scale={lunar ? 1 : small ? 1 : 2}/>;
}
