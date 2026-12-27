// Works out a part's finish from its material's name. The still picture and the 3D view both use this.
export const FINISHES = ["wood", "metal", "plastic", "gloss", "rubber", "glass", "stone", "fabric", "plain"] as const;
export type Finish = (typeof FINISHES)[number];
const WORDS: [Finish, RegExp][] = [
  ["plain", /fiberglass|glass.?fill|plaster/i],
  ["glass", /glass|clear|transparent/i],
  ["rubber", /rubber|tpu|tpe|silicone|neoprene|foam/i],
  ["metal", /steel|alumin|brass|copper|bronze|iron|titanium|zinc|chrome|gold|silver/i],
  ["plastic", /pla\b|petg|abs\b|asa\b|nylon|plastic|acrylic|poly|resin|acetal|delrin|hdpe|pvc|ceramic|porcelain/i],
  ["stone", /stone|granite|marble|concrete|slate|brick/i],
  ["fabric", /fabric|cotton|wool|felt|leather|canvas|linen/i],
  ["wood", /oak|\bash\b|walnut|maple|birch|beech|cherry|pine|\bfir\b|cedar|mahogany|teak|poplar|spruce|ply|wood|bamboo|mdf/i],
];
export const finishOf = (m: string): Finish => WORDS.find(([, re]) => re.test(m))?.[0] ?? "plain";
