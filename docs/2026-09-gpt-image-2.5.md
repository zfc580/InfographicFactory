# GPT IMAGE 2.5 接入与积分定价更正（2026-09-09）

GPT IMAGE 2.5 使用 gpt-image-2.5-flare，仍排首位并默认选中。沿用 EvoLink 密钥和异步任务流程，quality=medium、n=1，支持 1K/2K/4K，不支持 512。

## 撤回之前的 3 积分定价

之前的“四分之一”来自接入文档对同名 medium 档位的图片输出 token 对比：1024×1024 下 2.5 为 439、2 为 1756。这是特定条件下的输出 token 数量关系，不是所有请求的整张总费用关系，也不能直接用于比较按张收费通道。直接把旧模型 10 积分除以四定为 3 分，依据不足，现已撤回。

用户截图显示 2.5 Flare/Sunburst 为 $0.027/千 token，GPT IMAGE 2（gpt-image-2）为 1K 起价 $0.015/张，计价单位不同。

重新核对发现 EvoLink 页面存在口径差异：GPT IMAGE 2 模型详情页将 gpt-image-2 标为按 token 收费，图片输出 $0.027/千 token；把 $0.015/张归给 gpt-image-2-beta。另一个官方低价说明页写 selected image routes 起价 $0.015/张。本项目提交的旧模型 ID 是 gpt-image-2，不能仅凭这些不同页面确认账户实际账单规则。

## 当前应用规则

- GPT IMAGE 2.5：暂定 10 积分/张，1K/2K/4K 沿用既有统一定价方式，界面标注暂定。
- GPT IMAGE 2：仍为 10 积分/张。
- Z Image Turbo：512 每张 1 分，其余每张 2 分。

10 分是核实真实账单前沿用旧模型的临时产品价格，不是已证明成本相同，也不保证覆盖全部分辨率或提示词的费用。没有补扣历史生成记录或调整已有余额。

若以截图的 $0.015/张对应 10 积分为基线，换算应为：向上取整（2.5 实际单张总费用 ÷ $0.015 × 10）。仅取 439 输出 token，输出费为 439/1000×$0.027=$0.011853，对应 7.902 分，取整为 8 分；但未包含文字输入费，且只对应示例尺寸，因此不能推广成全部图片定价。

确定长期价格需要同一账户、相同尺寸/质量/提示词的实际任务 usage 和扣费记录，确认旧模型基线与 2.5 总费用后再按比例定价。本次没有进行付费生图或确认实际账单。前后端共用价格表，隔离测试验证扣点与退款。

## 来源

- [接入文档：质量与输出 token 对照](https://evolink.ai/docs/en/api-manual/image-series/gpt-image-2.5/gpt-image-2.5-image-generation)
- [总价格页（结合用户截图）](https://evolink.ai/pricing)
- [GPT IMAGE 2 详情页：正式版和 Beta 计费区别](https://evolink.ai/gpt-image-2)
- [低价说明：selected image routes 起价](https://evolink.ai/lowest-price-guarantee)
