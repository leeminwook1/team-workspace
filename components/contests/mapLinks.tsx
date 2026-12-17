// 카카오맵 링크 (키 없이 쓰는 공개 주소) — 지도·로드뷰. 카드와 서울 지도(SeoulMap) 팝업에서 같이 쓴다.
export type MapPoint = { id: string; lat: number; lng: number; title: string; place: string; sub?: string; href?: string };

export const kakaoMapUrl = (place: string, lat?: number | null, lng?: number | null) =>
  lat != null && lng != null
    ? `https://map.kakao.com/link/map/${encodeURIComponent(place.replace(/,/g, " ") || "위치")},${lat},${lng}`
    : `https://map.kakao.com/link/search/${encodeURIComponent(place)}`;
export const roadviewUrl = (lat: number, lng: number) => `https://map.kakao.com/link/roadview/${lat},${lng}`;

/** 카드에 다는 위치 링크 — 좌표가 있으면 지도·로드뷰, 없으면 장소 이름으로 지도 검색 */
export function MapLinks({ place, lat, lng }: { place: string; lat: number | null; lng: number | null }) {
  if (!place && lat == null) return null;
  return (
    <>
      <a className="btn btn-line btn-xs" href={kakaoMapUrl(place, lat, lng)} target="_blank" rel="noopener noreferrer">📍 지도</a>
      {lat != null && lng != null && (
        <a className="btn btn-line btn-xs" href={roadviewUrl(lat, lng)} target="_blank" rel="noopener noreferrer">👀 로드뷰</a>
      )}
    </>
  );
}
