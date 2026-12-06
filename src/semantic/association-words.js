import { normalizeWord } from "./words.js";

// Short, bilingual image qualities for the local text model to rank.
// Each category provides several readings so the best term can change with the sentence.
const WORDS = {
  storm: { zh: ["阴沉", "沉重", "压抑", "翻涌"], en: ["gloomy", "heavy", "brooding", "turbulent"] },
  still_water: { zh: ["静谧", "澄澈", "倒映", "平缓"], en: ["stillness", "clarity", "reflection", "calm"] },
  flowing_water: { zh: ["流动", "轻快", "奔涌", "清凉"], en: ["fluidity", "lively", "rushing", "coolness"] },
  wind_vegetation: { zh: ["摇曳", "轻盈", "不安", "起伏"], en: ["swaying", "lightness", "restless", "undulating"] },
  coast: { zh: ["辽阔", "咸湿", "起伏", "澎湃"], en: ["vastness", "salty", "swelling", "surging"] },
  forest: { zh: ["幽深", "葱郁", "静谧", "荫凉"], en: ["depth", "lushness", "quietude", "shaded"] },
  desert: { zh: ["干燥", "苍茫", "炽热", "孤寂"], en: ["dryness", "vastness", "scorching", "solitude"] },
  mountain: { zh: ["巍峨", "辽远", "坚毅", "寂静"], en: ["towering", "remote", "steadfast", "silence"] },
  snow_ice: { zh: ["清寒", "洁白", "静默", "凝结"], en: ["chill", "whiteness", "silence", "frozen"] },
  fog: { zh: ["朦胧", "迷离", "幽静", "遮蔽"], en: ["hazy", "dreamlike", "hushed", "veiled"] },
  geothermal: { zh: ["温热", "蒸腾", "涌动", "斑斓"], en: ["warmth", "steaming", "surging", "vivid"] },
  aurora: { zh: ["流光", "幽蓝", "轻盈", "梦幻"], en: ["shimmer", "ethereal", "luminous", "dreamlike"] },
  volcano: { zh: ["炽烈", "喷涌", "积聚", "焦黑"], en: ["fierce", "erupting", "pressure", "blackened"] },
  wetland: { zh: ["湿润", "浅滩", "丰茂", "宁静"], en: ["damp", "shallows", "lushness", "tranquillity"] },
  grassland: { zh: ["开阔", "柔和", "自在", "摇曳"], en: ["openness", "gentle", "freedom", "swaying"] },
  autumn: { zh: ["暖意", "金黄", "飘落", "萧瑟"], en: ["warmth", "golden", "drifting", "wistful"] },
  lightning: { zh: ["骤闪", "锐利", "紧张", "破裂"], en: ["flash", "sharpness", "tension", "fracture"] },
  cave: { zh: ["幽暗", "深邃", "阴凉", "封闭"], en: ["darkness", "depth", "coolness", "enclosed"] },
  night_sky: { zh: ["深蓝", "辽远", "静谧", "微光"], en: ["indigo", "vastness", "quietude", "glimmer"] },
  waterfall: { zh: ["倾泻", "磅礴", "飞溅", "清凉"], en: ["cascading", "forceful", "splashing", "coolness"] },
  wildfire: { zh: ["灼热", "蔓延", "焦灼", "翻腾"], en: ["scorching", "spreading", "urgency", "seething"] },
  tide_pool: { zh: ["澄澈", "细微", "涟漪", "静谧"], en: ["clarity", "delicate", "ripples", "stillness"] },
  pollinators: { zh: ["轻盈", "生机", "暖意", "繁盛"], en: ["lightness", "vitality", "warmth", "abundance"] },
  wild_birds: { zh: ["自由", "轻盈", "警觉", "舒展"], en: ["freedom", "lightness", "alertness", "expansive"] },
};

export function associationCandidates(label, text, selectedWord, language) {
  const chinese = language ? language.startsWith("zh") : /\p{Script=Han}/u.test(text);
  const terms = WORDS[label]?.[chinese ? "zh" : "en"] ?? [];
  const word = normalizeWord(selectedWord);
  return terms.filter((term) => normalizeWord(term) !== word);
}
