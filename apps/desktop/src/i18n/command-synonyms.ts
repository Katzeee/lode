// Purpose: Centralizes non-literal conceptual command synonyms by semantic MessageKey and locale as part of the i18n dictionary.

import type { Locale, MessageKey } from "./types.ts";

export type CommandSynonymTable = Readonly<
  Partial<Record<MessageKey, Readonly<Partial<Record<Locale, readonly string[]>>>>>
>;

/**
 * Non-literal conceptual synonyms for Command Line search, keyed strictly by semantic MessageKey.
 * Translations of the command's own label are indexed automatically across all `supportedLocales`
 * and must never be duplicated here.
 */
export const COMMAND_SYNONYMS: CommandSynonymTable = {
  "outline.openNode": { en: ["zoom in", "focus"], "zh-CN": ["放大", "聚焦"] },
  "outline.openReference": { en: ["zoom in", "focus"], "zh-CN": ["放大"] },
  "outline.expandNode": { en: ["toggle", "unfold"] },
  "outline.collapseNode": { en: ["toggle", "fold"] },
  "outline.pinPage": { en: ["bookmark", "favorite"], "zh-CN": ["固定", "收藏"] },
  "outline.unpinPage": { en: ["unbookmark"], "zh-CN": ["取消固定"] },
  "nav.search": { en: ["find", "jump", "goto"], "zh-CN": ["查找", "跳转"] },
  "journal.goToToday": { en: ["daily", "journal"], "zh-CN": ["日记", "今日"] },
  "journal.goToThisWeek": { en: ["weekly", "journal", "calendar"], "zh-CN": ["周记", "周报", "日历"] },
  "journal.goToThisMonth": { en: ["monthly", "journal", "calendar"], "zh-CN": ["月记", "月报", "日历"] },
  "journal.goToThisYear": { en: ["yearly", "annual", "journal", "calendar"], "zh-CN": ["年记", "年报", "日历"] },
  "nav.focusSidebar": { en: ["navigation", "explorer"], "zh-CN": ["导航栏"] },
  "nav.focusMain": { en: ["pane", "editor", "outline"], "zh-CN": ["编辑区", "主区"] },
  "nav.focusNextRegion": { en: ["next pane", "cycle focus", "switch area"], "zh-CN": ["切换区域"] },
  "nav.supertags": { en: ["schema", "tags"], "zh-CN": ["标签库"] },
  "nav.trash": { en: ["deleted", "bin"] },
  "nav.back": { en: ["zoom out"], "zh-CN": ["后退"] },
  "outline.clearSelection": { en: ["unselect", "deselect"], "zh-CN": ["取消选择"] },
  "outline.indent": { en: ["nest", "tab"] },
  "outline.outdent": { en: ["unnest", "shift tab"], "zh-CN": ["反缩进"] },
  "outline.moveUp": { en: ["reorder up"] },
  "outline.moveDown": { en: ["reorder down"] },
  "trash.restoreToHome": { en: ["undelete"], "zh-CN": ["还原"] },
  // Intentionally omit `unlink` on delete/removeReference: `unlink` belongs exclusively to inline `reference.unlinkMention`.
  "outline.deleteNode": { en: ["remove", "trash"], "zh-CN": ["移除", "回收站"] },
  "outline.deleteSelected": { en: ["remove", "trash"], "zh-CN": ["移除"] },
  "outline.removeReference": { en: ["delete"], "zh-CN": ["删除"] },
  "done.showCheckbox": { en: ["todo", "task"], "zh-CN": ["待办"] },
  "done.hideCheckbox": { en: ["todo", "task"], "zh-CN": ["待办"] },
  "done.markDone": { en: ["complete", "check"], "zh-CN": ["勾选"] },
  "done.markNotDone": { en: ["incomplete", "uncheck"], "zh-CN": ["取消勾选"] },
  "done.cycleState": { en: ["toggle task", "mark done", "checkbox"], "zh-CN": ["完成状态", "循环"] },
  "field.configure": { en: ["field settings", "field type"], "zh-CN": ["字段设置"] },
  "field.displayVertically": { en: ["tuple layout", "field layout"] },
  "field.displayHorizontally": { en: ["tuple layout", "field layout"] },
  "field.makeDiscoverable": { en: ["publish field", "schema"], "zh-CN": ["发布字段"] },
  "field.convertToField": { en: ["create field", "new field", "tuple"], "zh-CN": ["创建字段", "新建字段"] },
  "liveSearch.convertToSearch": { en: ["live search", "query"], "zh-CN": ["动态搜索"] },
  "liveSearch.editQuery": { en: ["query builder", "search expression"], "zh-CN": ["查询构建器"] },
  "liveSearch.convertToPlain": { en: ["remove search"] },
  "view.collapseHiddenFields": { en: ["hidden fields hairline"] },
  "view.showHiddenFieldsInline": { en: ["hidden fields hairline"] },
  "tag.add": { en: ["supertag"] },
  "tag.removeTagMenu": { en: ["untag"] },
  "tag.removeNamed": { en: ["untag"] },
  "tag.convertToSupertag": { en: ["make supertag"] },
  "tag.publishToSchema": { en: ["schema"] },
  "homepage.configure": { en: ["template", "inspector"], "zh-CN": ["模板"] },
  "homepage.closeConfigure": { en: ["template", "inspector"], "zh-CN": ["模板"] },
  "reference.copy": { en: ["link"] },
  "reference.promote": { en: ["bring here", "original"] },
  "reference.setAlias": { en: ["rename reference"] },
  "reference.editAlias": { en: ["rename reference"] },
  "reference.removeAlias": { en: ["clear alias"] },
  "reference.openMention": { en: ["mention"] },
  "reference.unlinkMention": { en: ["unlink", "keep text", "mention"], "zh-CN": ["取消链接", "保留文本"] },
  "view.outline": { en: ["list"] },
  "view.columns": { en: ["display", "fields"], "zh-CN": ["显示列"] },
  "view.filterClear": { en: ["reset filters"] },
  "view.clearSort": { en: ["reset sort"] },
  "view.saveForEveryone": { en: ["default view"] },
  "view.discardPersonal": { en: ["reset personal view"] },
  "view.enableVimMode": { en: ["modal", "normal mode", "keyboard"], "zh-CN": ["键盘模式"] },
  "view.disableVimMode": { en: ["modal", "normal mode", "keyboard"], "zh-CN": ["键盘模式"] },
  "view.enableVimCursorBlink": { en: ["caret", "blink", "cursor"], "zh-CN": ["光标", "闪烁"] },
  "view.disableVimCursorBlink": { en: ["caret", "blink", "cursor"], "zh-CN": ["光标", "闪烁"] },
  "homepage.removeTab": { en: ["delete tab"] },
  "debug.inspectNode": { en: ["inspect", "facts"], "zh-CN": ["检视"] },
  "debug.inspectField": { en: ["inspect field", "field definition"], "zh-CN": ["检视字段"] },
  "debug.inspectSupertag": { en: ["inspect", "facts"], "zh-CN": ["检视"] },
  "debug.inspectTuple": { en: ["inspect", "facts"], "zh-CN": ["检视"] },
  "debug.copyNodeId": { en: ["debug", "address"] },
};

/** Returns all localized conceptual synonyms registered for a semantic `MessageKey`. */
export function commandSynonymsForKey(key: MessageKey): readonly string[] {
  const byLocale = COMMAND_SYNONYMS[key];
  if (byLocale === undefined) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of Object.values(byLocale)) {
    if (list === undefined) {
      continue;
    }
    for (const term of list) {
      if (!seen.has(term)) {
        seen.add(term);
        out.push(term);
      }
    }
  }
  return out;
}
