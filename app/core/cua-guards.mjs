const VISUAL_CUE_RE =
  /(画布|图形|形状|颜色|图片|图像|截图|照片|画面|图标|图表|图案|视频)/
const INSPECT_VERB_RE =
  /(看|查看|观察|识别|描述|告诉我|说出|读取|辨认|分辨|看一下|看看)/
const ASK_VERB_RE =
  /(告诉我|有哪些|有什么|是什么|什么颜色|颜色是什么|几个|多少|列出|列举|描述|读一下|说出|写出|回答|看一下|看看)/
const REPORT_VERB_RE = ASK_VERB_RE

/** 只有在任务确实要求“看/识别画面里的内容”时才返回 true，避免把所有带图片路径的任务都算成视觉任务。 */
export function taskNeedsVision(text = '') {
  const s = String(text || '')
  if (!VISUAL_CUE_RE.test(s)) return false
  return INSPECT_VERB_RE.test(s) || ASK_VERB_RE.test(s)
}

/** 针对“图形/颜色/数量”这类可核验的视觉问答做完成摘要检查。 */
export function checkVisualAnswer(task = '', summary = '') {
  const taskText = String(task || '')
  const answer = String(summary || '')
  if (!taskNeedsVision(taskText) || !REPORT_VERB_RE.test(taskText)) return { ok: true }
  const colorRe = /(红色|红|橙色|橙|黄色|黄|绿色|绿|青色|青|蓝色|蓝|紫色|紫|粉色|粉|黑色|黑|白色|白|灰色|灰|棕色|棕|褐色|褐|金色|金|银色|银|彩色|透明|米色|卡其|深色|浅色)/
  const shapeRe = /(圆形|圆|正方形|方|三角|星|菱|椭圆|矩形|多边形|心形|五角|梯形|平行四边|六边|八边)/
  const countRe = /[0-9零〇一二两三四五六七八九十百千万]/
  if (/(颜色|什么色)/.test(taskText) && !colorRe.test(answer)) {
    return { ok: false, error: '回答没有说明颜色；用户问的是颜色，不能只报窗口标题或泛泛说“显示某内容”' }
  }
  if (/(图形|形状|图案)/.test(taskText) && !shapeRe.test(answer)) {
    return { ok: false, error: '回答没有列出具体图形；用户问的是图形，不能只写“图形/几何图形”' }
  }
  if (/(几个|多少|数量)/.test(taskText) && !countRe.test(answer)) {
    return { ok: false, error: '回答没有说明数量；用户问的是几个/多少' }
  }
  return { ok: true }
}
