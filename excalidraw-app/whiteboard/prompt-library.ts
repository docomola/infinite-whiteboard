/**
 * AI 画板提示词库：内置 9 个分类共 32 条常用生图提示词，支持收藏与自定义提示词（localStorage 持久化）。
 */

export interface PromptTemplate {
  id: string;
  title: string;
  prompt: string;
  category: string;
  builtin?: boolean;
}

export const PROMPT_CATEGORIES = [
  "全部",
  "我的收藏",
  "摄影写真",
  "插画绘本",
  "海报设计",
  "产品电商",
  "建筑空间",
  "3D 渲染",
  "国风水墨",
  "科幻概念",
  "头像图标",
] as const;

export const BUILTIN_PROMPTS: PromptTemplate[] = [
  // 摄影写真
  { id: "ph-1", category: "摄影写真", title: "晨雾江南水乡", prompt: "晨雾中的江南水乡，青石拱桥与乌篷船，白墙黛瓦倒映在平静河面，柔和晨光穿透薄雾，胶片质感，35mm 镜头，高细节" },
  { id: "ph-2", category: "摄影写真", title: "海边日落人像", prompt: "海边日落人像，逆光金色轮廓光，海风轻拂长发，胶片颗粒感，浅景深，温柔治愈氛围，电影感调色" },
  { id: "ph-3", category: "摄影写真", title: "雪山木屋星空", prompt: "雪山脚下的红色小木屋，窗外是璀璨银河与雪山剪影，屋内透出暖黄灯光，长曝光星空摄影，冷蓝与暖橙对比" },
  { id: "ph-4", category: "摄影写真", title: "雨夜霓虹街头", prompt: "雨夜的城市街头，湿润路面反射霓虹灯牌，撑着透明雨伞的行人，青橙电影色调，浅景深，王家卫式氛围" },
  // 插画绘本
  { id: "il-1", category: "插画绘本", title: "提灯小狐狸", prompt: "森林里的一只小狐狸抱着一盏暖黄灯笼，脚下是蘑菇与落叶，温暖童趣绘本风格，水彩与彩铅质感，柔和光影" },
  { id: "il-2", category: "插画绘本", title: "云端鲸鱼", prompt: "漂浮在云海之上的巨大鲸鱼与小飞艇，星光点点的梦幻天空，童话绘本插画，柔和粉蓝色调，细腻笔触" },
  { id: "il-3", category: "插画绘本", title: "小熊一家野餐", prompt: "春日草地上野餐的小熊一家，格子餐布、三明治与果酱，扁平手绘插画风格，明快马卡龙配色，童趣可爱" },
  { id: "il-4", category: "插画绘本", title: "月球兔子邮局", prompt: "月球表面上的小兔子邮局，歪歪扭扭的邮筒与星星邮票，治愈系儿童插画，奶油色调，细腻纸张纹理" },
  // 海报设计
  { id: "po-1", category: "海报设计", title: "极简音乐节海报", prompt: "极简风格夏日音乐节海报，几何色块与流动的声波线条，大胆撞色柠檬黄与电光蓝，中心大标题留白区域，现代平面设计" },
  { id: "po-2", category: "海报设计", title: "新中式茶饮海报", prompt: "新中式茶饮新品海报，水墨远山与留白，一枝嫩绿茶芽，书法感竖排排版，雅致米白与青绿色调，高级东方美学" },
  { id: "po-3", category: "海报设计", title: "科技发布会主视觉", prompt: "未来科技发布会主视觉海报，深蓝至紫黑渐变背景，中心悬浮发光玻璃球体，光晕与粒子线条，极简英文装饰字，高级未来感" },
  { id: "po-4", category: "海报设计", title: "复古咖啡店海报", prompt: "复古风咖啡店开业海报，暖棕与奶油配色，手绘咖啡豆与蒸汽插画，复古衬线英文字体排版，做旧纸张纹理" },
  // 产品电商
  { id: "ec-1", category: "产品电商", title: "精华瓶水光棚拍", prompt: "高端护肤品精华液玻璃瓶置于湿润岩石上，周围水珠飞溅，棚拍硬光与柔光结合，极简高级灰背景，产品广告摄影" },
  { id: "ec-2", category: "产品电商", title: "跑鞋悬浮主图", prompt: "运动跑鞋悬浮构图，环绕动态流光线条与飞溅水滴，撞色橙蓝渐变背景，强烈速度感，电商主图，商业产品渲染" },
  { id: "ec-3", category: "产品电商", title: "陶瓷杯生活场景", prompt: "手工陶瓷马克杯放在原木桌面上，旁边有干花、翻开的书与午后暖阳窗影，生活方式摄影，日系清透色调" },
  { id: "ec-4", category: "产品电商", title: "耳机充电仓渲染", prompt: "透明磨砂蓝牙耳机与充电仓，柔光渐变浅紫背景，细腻材质，洁净无杂质的 3C 产品视觉渲染，微距细节" },
  // 建筑空间
  { id: "ar-1", category: "建筑空间", title: "极简混凝土住宅", prompt: "现代极简清水混凝土住宅，大面积落地窗透出暖光，黄昏粉紫天空，草坪与水池倒影，建筑摄影，对称构图" },
  { id: "ar-2", category: "建筑空间", title: "日式原木客厅", prompt: "日式原木风客厅，榻榻米、纸拉门、低矮茶几与一株绿植，柔和自然采光，温暖木色，室内设计效果图，高细节" },
  { id: "ar-3", category: "建筑空间", title: "未来空中花园", prompt: "未来城市的空中花园建筑，层叠的白色露台与大量绿植，玻璃连廊连接两栋塔楼，晴朗蓝天，建筑概念渲染" },
  { id: "ar-4", category: "建筑空间", title: "山谷玻璃书店", prompt: "山谷溪流旁的玻璃书店，夜晚室内透出温暖灯光，松林环绕，屋顶覆满苔藓，建筑表现图，宁静治愈" },
  // 3D 渲染
  { id: "r3-1", category: "3D 渲染", title: "黏土小机器人", prompt: "可爱黏土风格小机器人双手抱着热咖啡杯，圆润软萌材质，奶油白与浅蓝配色，柔和棚拍光，C4D 盲盒质感" },
  { id: "r3-2", category: "3D 渲染", title: "等距迷你咖啡店", prompt: "等距视角的迷你咖啡店微缩场景，吧台、咖啡机与露天座椅，清新薄荷绿配色，3D 渲染，高细节，柔和阴影" },
  { id: "r3-3", category: "3D 渲染", title: "玻璃几何折射", prompt: "透明玻璃与亚克力材质的抽象几何体组合，折射出彩虹光斑，极简米白背景，高级 3D 渲染，柔和光线追踪" },
  // 国风水墨
  { id: "cn-1", category: "国风水墨", title: "水墨山水孤舟", prompt: "水墨山水画，远山层叠云雾缭绕，江面一叶孤舟与蓑笠翁，大面积留白意境，宣纸纹理，淡墨渲染" },
  { id: "cn-2", category: "国风水墨", title: "工笔花鸟", prompt: "工笔花鸟画，枝头喜鹊与盛开牡丹，细腻线条与典雅设色，浅米色绢本底，传统中国画构图" },
  { id: "cn-3", category: "国风水墨", title: "敦煌飞天", prompt: "敦煌飞天元素国潮插画，飘带流云与莲花，赭石、石青与金色配色，东方美学，装饰性构图，细腻纹理" },
  // 科幻概念
  { id: "sf-1", category: "科幻概念", title: "赛博朋克街角", prompt: "赛博朋克雨夜街角，全息广告牌与霓虹灯管，蒸汽从地面升起，电影概念设计，高对比冷暖撞色，细节丰富" },
  { id: "sf-2", category: "科幻概念", title: "双日落星球", prompt: "星际旅人站在红色沙漠星球的高崖上，远望两颗落日，巨大行星悬于天际，硬核科幻概念艺术，史诗构图" },
  { id: "sf-3", category: "科幻概念", title: "太空电梯", prompt: "宏伟的太空电梯穿过厚重云层直入星空，地面基地灯光点点，宏大尺度感，写实科幻电影概念图，体积光" },
  // 头像图标
  { id: "av-1", category: "头像图标", title: "扁平卡通头像", prompt: "扁平化极简头像，圆角方形构图，蓝紫渐变背景，微笑的卡通人物头像，简洁几何形状，干净清爽" },
  { id: "av-2", category: "头像图标", title: "3D 程序员小猫", prompt: "3D 卡通头像，戴黑框眼镜的程序员小猫，抱着笔记本电脑，柔和粉紫渐变背景，圆润萌系，盲盒手办质感" },
  { id: "av-3", category: "头像图标", title: "折纸飞鸟 App 图标", prompt: "App 图标设计，一只折纸风格的蓝色飞鸟，简洁渐变圆角底，轻微立体投影，现代扁平图标，高清" },
];

const CUSTOM_KEY = "infinite-whiteboard:aicanvas-prompts";
const FAV_KEY = "infinite-whiteboard:aicanvas-prompt-favs";

export function loadCustomPrompts(): PromptTemplate[] {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY);
    if (!raw) {
      return [];
    }
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) {
      return [];
    }
    return arr
      .filter((p) => p && typeof p.prompt === "string" && p.prompt.trim())
      .map((p, i) => ({
        id: typeof p.id === "string" && p.id ? p.id : `cu-${Date.now()}-${i}`,
        title: typeof p.title === "string" && p.title.trim() ? p.title.trim().slice(0, 40) : "我的提示词",
        prompt: String(p.prompt).slice(0, 2000),
        category: "我的收藏",
      }));
  } catch {
    return [];
  }
}

function persistCustom(list: PromptTemplate[]): void {
  try {
    localStorage.setItem(CUSTOM_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export function addCustomPrompt(title: string, prompt: string): PromptTemplate[] {
  const text = String(prompt || "").trim();
  if (!text) {
    return loadCustomPrompts();
  }
  const t = String(title || "").trim() || text.replace(/\s+/g, " ").slice(0, 16);
  const list = loadCustomPrompts();
  const item: PromptTemplate = {
    id: `cu-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
    title: t.slice(0, 40),
    prompt: text.slice(0, 2000),
    category: "我的收藏",
  };
  const next = [item, ...list].slice(0, 100);
  persistCustom(next);
  return next;
}

export function removeCustomPrompt(id: string): PromptTemplate[] {
  const next = loadCustomPrompts().filter((p) => p.id !== id);
  persistCustom(next);
  return next;
}

export function loadFavoriteIds(): string[] {
  try {
    const raw = localStorage.getItem(FAV_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export function saveFavoriteIds(ids: string[]): void {
  try {
    localStorage.setItem(FAV_KEY, JSON.stringify([...new Set(ids)]));
  } catch {
    // ignore
  }
}

/** 按分类 + 关键词过滤提示词（"我的收藏" = 收藏的内置 + 自定义） */
export function filterPrompts(
  category: string,
  query: string,
  favIds: string[],
  custom: PromptTemplate[],
): PromptTemplate[] {
  const q = query.trim().toLowerCase();
  let list: PromptTemplate[];
  if (category === "我的收藏") {
    const favs = BUILTIN_PROMPTS.filter((p) => favIds.includes(p.id));
    list = [...custom, ...favs];
  } else if (category === "全部") {
    list = [...custom, ...BUILTIN_PROMPTS];
  } else {
    list = BUILTIN_PROMPTS.filter((p) => p.category === category);
  }
  if (!q) {
    return list;
  }
  return list.filter(
    (p) =>
      p.title.toLowerCase().includes(q) ||
      p.prompt.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q),
  );
}
