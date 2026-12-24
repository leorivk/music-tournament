/** 접어 둔 것을 여닫는 버튼. 열려 있을 때는 누르면 접힌다고 적는다 */
export function FoldLabel({ closed, open }: { closed: string; open: string }) {
  return (
    <summary>
      <span className="when-closed">{closed}</span>
      <span className="when-open">{open}</span>
    </summary>
  );
}
