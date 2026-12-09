import { onBeforeUnmount, ref, watch } from "vue";
import type { useEmbeddedStore } from "../stores/embedded";
import type { RailItem } from "./useAccountRailItems";

export interface AccountRailInteractionsContext {
  embedded: ReturnType<typeof useEmbeddedStore>;
  closeItem: (item: RailItem) => Promise<void>;
}

/**
 * Drag-to-reorder and context-menu lifecycle for the account rail chips.
 */
export function useAccountRailInteractions(ctx: AccountRailInteractionsContext) {
  const { embedded, closeItem } = ctx;

  /**
   * 身份条的拖拽排序，与标签条的拖拽同一套手势。
   *
   * 拖动数据用独立的 MIME（`x-ensemble-instance`），和页面拖拽
   * （`x-ensemble-page`）互不误认：把身份拖到舞台上不该被当成页面接收，
   * 反过来也是。外部实例（系统浏览器）不参与——它们的顺序不是本进程的
   * tabs 数组排的，没有可搬的块。
   */
  const dragInstanceId = ref<string | null>(null);
  const chipDropHint = ref<{ instanceId: string; edge: "before" | "after" } | null>(null);

  function onChipDragStart(item: RailItem, event: DragEvent): void {
    if (item.external) {
      event.preventDefault();
      return;
    }
    dragInstanceId.value = item.instanceId;
    event.dataTransfer?.setData("application/x-ensemble-instance", item.instanceId);
    event.dataTransfer?.setData("text/plain", item.instanceId);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
  }

  function onChipDragEnd(): void {
    dragInstanceId.value = null;
    chipDropHint.value = null;
  }

  function onChipDragOver(item: RailItem, event: DragEvent): void {
    const dragId = dragInstanceId.value;
    if (!dragId || dragId === item.instanceId || item.external) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const edge: "before" | "after" =
      event.clientX - rect.left < rect.width / 2 ? "before" : "after";
    chipDropHint.value = { instanceId: item.instanceId, edge };
  }

  function onChipDragLeave(item: RailItem): void {
    if (chipDropHint.value?.instanceId === item.instanceId) chipDropHint.value = null;
  }

  async function onChipDrop(item: RailItem, event: DragEvent): Promise<void> {
    event.preventDefault();
    const dragId = dragInstanceId.value;
    const hint = chipDropHint.value;
    chipDropHint.value = null;
    dragInstanceId.value = null;
    if (!dragId || dragId === item.instanceId || item.external) return;
    if (!hint || hint.instanceId !== item.instanceId) return;
    await embedded.dropInstance(dragId, item.instanceId, hint.edge);
  }

  function chipDropClass(item: RailItem): Record<string, boolean> {
    const hint = chipDropHint.value;
    if (!dragInstanceId.value || !hint || hint.instanceId !== item.instanceId) return {};
    return { [`drop-${hint.edge}`]: true };
  }

  /**
   * 一个条目的右键菜单。
   *
   * 关闭原来是一颗常驻在行末的小叉。在竖向列表里它还站得住——行很宽、叉在右端
   * 一格；换成顶栏的横向条目后，一颗叉要吃掉 16px，而条目本身只有一条名字那么
   * 宽，「关掉它」把一个只有一行的条变成两段信息，还很容易误点。
   *
   * 关一个会话本来也不是随手动作，所以它挪到右键菜单：浏览器里关标签、关窗口都
   * 在菜单里，这里沿用同一套。菜单项按条目类型分——内置实例是「关闭」，系统浏览
   * 器实例是「停止」。
   */
  const menu = ref<{ item: RailItem; x: number; y: number } | null>(null);

  function openMenu(item: RailItem, event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    // 菜单贴着指针；靠近窗口右下角时向内翻，免得菜单跑到窗外。
    const width = 132;
    const height = 34;
    menu.value = {
      item,
      x: Math.min(event.clientX, window.innerWidth - width - 8),
      y: Math.min(event.clientY, window.innerHeight - height - 8),
    };
  }

  /** 菜单开着时，任何一次别处的按下、Esc 或滚动都收起它。 */
  function onMenuDismiss(event: Event): void {
    const target = event.target as Node | null;
    if (target && (target as HTMLElement).closest?.("[data-rail-menu]")) return;
    menu.value = null;
  }

  function onMenuKeydown(event: KeyboardEvent): void {
    if (event.key === "Escape") closeMenu();
  }

  function closeMenu(): void {
    menu.value = null;
  }

  watch(menu, (open) => {
    if (open) {
      document.addEventListener("pointerdown", onMenuDismiss, true);
      document.addEventListener("keydown", onMenuKeydown);
      window.addEventListener("resize", closeMenu);
      window.addEventListener("scroll", closeMenu, true);
    } else {
      document.removeEventListener("pointerdown", onMenuDismiss, true);
      document.removeEventListener("keydown", onMenuKeydown);
      window.removeEventListener("resize", closeMenu);
      window.removeEventListener("scroll", closeMenu, true);
    }
  });

  onBeforeUnmount(closeMenu);

  async function closeFromMenu(): Promise<void> {
    const target = menu.value?.item;
    menu.value = null;
    if (target) await closeItem(target);
  }

  return {
    onChipDragStart,
    onChipDragEnd,
    onChipDragOver,
    onChipDragLeave,
    onChipDrop,
    chipDropClass,
    menu,
    openMenu,
    closeFromMenu,
  };
}
