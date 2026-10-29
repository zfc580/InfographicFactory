// Content, composition and appearance stay independent. Preview palettes mirror these prompts.
export const stylePacks = [
  {
    id:'xiaohongshu_cover',name:'清晰资料卡',description:'暖纸、陶红重点与规整分区，适合复习、知识全解和自测。',
    layout:'清楚的编辑网格，主次分明的区块与细线；区块数量由本图内容决定，信息丰富时紧凑对齐。',
    visualKeywords:'warm editorial infographic, crisp typography, restrained terracotta accents, clean ruled sections',
    colors:'纸底 #F7F1E7，正文 #253832，重点陶红 #B95D50，辅助青绿 #567C70；强调色只用于标题、标记和少量重点。',
    illustration:'用简洁线描或小型示意图解释内容，图形与文字对应；自测区域保持低墨量和充足作答空间。',
    typography:'主标题清楚醒目，正文使用端正印刷体，图中已给公式和符号按原样保留。',
    negative:'省略营销贴纸、装饰口号和复杂底纹；保持所有正文清楚，必要外语、字母、单位照常呈现。',
    preview:{image:'/assets/styles/editorial-v2.webp',label:'重点分区 · 暖纸陶红'}
  },
  {
    id:'oriental_watercolor',name:'东方淡彩',description:'暖纸、细线与低饱和水彩，适合诗词意境和自然主题。',
    layout:'一幅连贯场景与干净文字留白相互衔接；讲解内容使用轻分隔与自然阅读顺序。',
    visualKeywords:'delicate Chinese watercolor, warm paper, fine brush lines, soft atmospheric washes',
    colors:'纸底 #F5F0E5，深墨 #263D35，青绿 #78978A，淡赭 #C69B71，灰蓝 #BCCCD4；用深浅与留白塑造层次。',
    illustration:'以细线和透明水彩表现原文明确的景物与情绪，人物比例自然；昼夜、季节、天气与月相以原文为准，明月和夜景要有可信光线。',
    typography:'标题适度书写感，正文端正规整，文字与背景保持足够对比，完整诗句按语义停顿排版。',
    negative:'复杂景物避开文字区，使用克制的纸张纹理；避免给所有主题套用同一月亮、窗景或人物。',
    preview:{image:'/assets/styles/watercolor-v2.webp',label:'诗意场景 · 细线淡彩'}
  },
  {
    id:'fresh_textbook',name:'清爽课本风',description:'奶白、柔和蓝绿和亲和插画，适合儿童阅读和概念讲解。',
    layout:'舒展的学习版面，文案和对应插图就近排列；用轻色分区组织已给内容。',
    visualKeywords:'soft textbook illustration, friendly educational diagram, clean shapes, gentle blue and sage palette',
    colors:'奶白 #F7F5EC，正文 #263D35，浅蓝 #DCEAF1，鼠尾草绿 #DCE6D7，少量淡赭 #C69754。',
    illustration:'亲和的儿童读物插画，圆润而准确的简图；图示数量、单位、关系与材料一致，避免把知识图变成纯装饰。',
    typography:'清楚的中文印刷体，标题与正文层级稳定，公式和图示标注留足空间，便于学生阅读。',
    negative:'避免荧光色、夸张贴纸和堆砌图标，背景保持安静；原文必要符号和外语正常保留。',
    preview:{image:'/assets/styles/textbook-v2.webp',label:'亲和插画 · 柔和蓝绿'}
  },
  {
    id:'blackboard_class',name:'青绿黑板',description:'深青绿底、规整粉笔笔触与清楚标注，适合图解和步骤讲解。',
    layout:'规整板书层级和清楚分区；连接线、箭头和括号只表达材料已有的结构与关系。',
    visualKeywords:'deep teal classroom chalkboard, neat chalk lettering, fine line diagrams, restrained chalk texture',
    colors:'深青绿 #244A40，粉笔白 #F8F4E8，浅黄 #E8CF86，辅助淡蓝 #AED0DC；正文与底色保持高对比。',
    illustration:'使用清楚的粉笔线描、几何图形和必要标注，所有数量与公式对齐；诗词主题使用简练场景线描。',
    typography:'端正规整的粉笔字，正文清楚，文字与图形留足距离；已有公式、单位与符号准确保留。',
    negative:'粉尘和擦痕保持极轻，避免脏乱黑板、真实摄影和过度涂鸦。',
    preview:{image:'/assets/styles/blackboard-v2.webp',label:'清楚板书 · 粉笔线描'}
  }
];

// A former low-ink worksheet style is now part of the editorial card family.
export function resolveStyleId(id) { return id === 'exercise_book' ? 'xiaohongshu_cover' : id; }
export const ratios = ['3:4','9:16','4:3','16:9','1:1'];
export const imageSizes = [
  {value:'512',label:'512',description:'低成本预览，密集文字建议选择更高分辨率'},
  {value:'1K',label:'1K',description:'适合日常使用，文字较多时可选2K'},
  {value:'2K',label:'2K',description:'适合原文、讲解和自测同图呈现'},
  {value:'4K',label:'4K',description:'适合长诗文或细节较多的正式输出'}
];
