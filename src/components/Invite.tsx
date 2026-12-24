import { inviteLink, sendLink, SHARES } from "../api";
import { Go } from "./Go";

/** 참가 링크. 폰에서는 메신저로 바로 보내고, PC에서는 복사한다 */
export function InviteButton({ code, title, flash, className }: { code: string; title: string; flash: (m: string) => void; className?: string }) {
  return (
    <Go
      className={className}
      onClick={async () => {
        if ((await sendLink(title, inviteLink(code))) === "copied") flash("참가 링크를 복사했어요. 친구들에게 붙여 넣어 주세요");
      }}
    >
      {SHARES ? "친구에게 링크 보내기" : "참가 링크 복사하기"}
    </Go>
  );
}
