import { Icon } from "@/components/icons";
import { PHOTO_EDITOR } from "@/lib/photoEditor";
import { VIDEO_EDITOR } from "@/lib/videoEditor";
import "@/components/hubTabs.css";

// 편집 — 사진·영상 편집기 고르기 (둘 다 새 창)
export default function EditPage() {
  return (
    <>
      <div className="page-head"><div><h1 className="page-title">편집</h1><p className="page-sub">설치하지 않고 바로 편집해요. 새 창으로 열려요.</p></div></div>
      <div className="ed-pick">
        <a className="card" href={PHOTO_EDITOR} target="_blank" rel="noopener noreferrer"><Icon name="image" size={26} /><span><b>사진 편집</b><small>자동 보정, 색 조절, 자르기, 잘 나온 사진 고르기</small></span></a>
        <a className="card" href={VIDEO_EDITOR} target="_blank" rel="noopener noreferrer"><Icon name="film" size={26} /><span><b>영상 편집</b><small>자르고 이어 붙이기, 자막과 음악, MP4로 저장</small></span></a>
      </div>
      <p className="muted-note">과제 사진은 과제 화면의 <b>보정하기</b>와 <b>영상 만들기</b>로 여는 게 더 빨라요. 사진이 바로 들어가 있어요.</p>
    </>
  );
}
