export const stylePacks = [
  {
    id: "xiaohongshu_cover",
    name: "小红书资料风",
    description: "强标题、强收藏感，适合资料号封面、合集和可转发知识图。",
    layout: "资料号信息图构图，标题具有第一视觉优先级，正文分区清楚，重点结论、考点或收藏提示要醒目。",
    visualKeywords: "high-impact Xiaohongshu education infographic, bold title, clean content blocks, social media study notes, premium editorial layout",
    colors: "奶白、珊瑚红、墨黑、少量青绿或金色点缀",
    illustration: "可以使用少量图标、标签、批注框或知识点装饰增强信息流识别度，但不能影响文字可读性。",
    typography: "中文标题、知识点和正文必须清晰准确，标题醒目，正文不变形，适合手机端阅读。",
    negative: "不要乱码，不要错别字，不要英文，不要廉价营销海报感，不要过度拥挤，不要多余水印或二维码。",
    preview: {
      background: "linear-gradient(135deg, #fff4e8 0%, #ff7b6f 54%, #1f2d2b 100%)",
      accent: "#e53d30",
      label: "收藏封面"
    }
  },
  {
    id: "fresh_textbook",
    name: "清爽课本风",
    description: "干净、亲和、阅读压力低，适合老师、家长、学生收藏或打印。",
    layout: "学习卡片式构图，顶部标题清楚，中部为知识正文，下方或侧边用简洁插图、例题或重点框辅助理解。",
    visualKeywords: "fresh educational illustration, clean textbook card, bright friendly design, soft colors, neat learning poster",
    colors: "浅蓝、嫩绿、奶白、少量明黄色",
    illustration: "插图应像小学课本或儿童读物，柔和、有亲和力，不幼稚杂乱。",
    typography: "中文标题、正文和例题必须清晰准确，字号适合学生阅读，整体留白舒适。",
    negative: "不要乱码，不要错别字，不要英文，不要复杂背景，不要花哨字体，不要遮挡正文。",
    preview: {
      background: "linear-gradient(135deg, #eef9ff 0%, #d8f1df 55%, #ffefad 100%)",
      accent: "#28726a",
      label: "清新学习"
    }
  },
  {
    id: "exercise_book",
    name: "练习册风",
    description: "题目区、作答区和答案区清楚，适合每日一练、默写和打印。",
    layout: "练习册式版面，顶部显示年级/主题，中部为题目或挖空内容，下方预留作答空间；如果是答案页，要清楚分隔答案和解析。",
    visualKeywords: "clean workbook worksheet, educational practice sheet, neat grids, clear answer area, printable study material",
    colors: "纸白、浅灰、铅笔蓝、批注红、低饱和绿色",
    illustration: "以轻量线框、题号、分割线、方格或小图标辅助理解，不要使用复杂背景。",
    typography: "中文题目和答案必须清晰准确，字号适合学生阅读，题号、作答区和答案区层级明确。",
    negative: "不要乱码，不要错别字，不要英文，不要花哨背景，不要遮挡作答区，不要让题目拥挤。",
    preview: {
      background: "linear-gradient(135deg, #ffffff 0%, #edf5fb 58%, #b9d7ea 100%)",
      accent: "#2f6f9f",
      label: "练习打印"
    }
  },
  {
    id: "blackboard_class",
    name: "课堂图解风",
    description: "像老师讲题一样拆解步骤，适合例题讲解、概念图解和诗词画面理解。",
    layout: "课堂讲解式构图，左侧或上方展示问题/主题，中部用步骤、箭头、图形或场景拆解，底部突出结论和易错提醒。",
    visualKeywords: "classroom teaching infographic, step-by-step visual explanation, clear diagram arrows, structured educational board, friendly concept map",
    colors: "深青绿、粉笔白、浅黄重点、红色批注、少量蓝色辅助",
    illustration: "可使用箭头、括号、流程标注、简单图形或诗意场景辅助解释，不要真实人物摄影。",
    typography: "中文步骤、公式、标注和答案必须清晰准确，像老师讲解但保持规整可读。",
    negative: "不要乱码，不要错别字，不要英文，不要脏乱黑板，不要过度涂鸦，不要遮挡公式或关键文字。",
    preview: {
      background: "linear-gradient(135deg, #203b35 0%, #355f53 58%, #f1d77a 100%)",
      accent: "#f1d77a",
      label: "讲解图解"
    }
  }
];

export const ratios = ["3:4", "9:16", "4:3", "16:9", "1:1"];

export const imageSizes = [
  { value: "512", label: "512", description: "0.5K，速度快，适合低成本预览" },
  { value: "1K", label: "1K", description: "默认分辨率，适合日常发布测试" },
  { value: "2K", label: "2K", description: "更清晰，适合正式发布" },
  { value: "4K", label: "4K", description: "最高分辨率，耗时和成本更高" }
];
