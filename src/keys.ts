// 진행 화면·결과 화면의 키보드 단축키를 막아야 하는 때.
// 글을 쓰는 중이거나, 가운데 창(새 방 만들기 등)이나 내 정보 창이 열려 있으면 뒤 화면 단축키는 쉰다.
export function ignoreShortcut(e: KeyboardEvent): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return true;
  const t = e.target;
  if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement) return true;
  if (t instanceof HTMLElement && (t.isContentEditable || t.closest("dialog, .profile-pop"))) return true;
  if (document.querySelector("dialog[open], .profile-pop")) return true;
  return false;
}
