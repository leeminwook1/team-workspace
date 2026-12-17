"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";
import "./smap.css";
import { kakaoMapUrl, roadviewUrl } from "./mapLinks";
export type { MapPoint } from "./mapLinks";

// 서울 지도 — 전시·클래스 위치를 점으로 보여 준다 (오픈스트리트맵, 키 없음).
// 같은 장소의 여러 항목은 점 하나로 묶고 숫자를 단다. 점을 누르면 목록과 카카오맵·로드뷰 링크가 뜬다.


const SEOUL: [number, number] = [37.5665, 126.978];
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type MapPoint = import("./mapLinks").MapPoint;

export default function SeoulMap({ points }: { points: MapPoint[] }) {
  const box = useRef<HTMLDivElement>(null);
  const mapRef = useRef<any>(null);
  const layerRef = useRef<any>(null);

  // 지도는 한 번만 만든다
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (cancelled || !box.current || mapRef.current) return;
      const map = L.map(box.current, { center: SEOUL, zoom: 11, scrollWheelZoom: true });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
      }).addTo(map);
      mapRef.current = map;
      layerRef.current = L.layerGroup().addTo(map);
      draw(L);
    })();
    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 거른 목록이 바뀌면 점을 다시 찍는다
  useEffect(() => {
    if (!mapRef.current) return;
    import("leaflet").then((m) => draw(m.default));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points]);

  function draw(L: any) {
    const map = mapRef.current, layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const groups = new Map<string, MapPoint[]>();
    for (const p of points) {
      const k = `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
      groups.set(k, [...(groups.get(k) ?? []), p]);
    }
    const bounds: [number, number][] = [];
    groups.forEach((list) => {
      const { lat, lng, place } = list[0];
      bounds.push([lat, lng]);
      const icon = L.divIcon({
        className: "smap-pin-wrap",
        html: `<span class="smap-pin">${list.length > 1 ? list.length : ""}</span>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      const rows = list.slice(0, 8).map((p) =>
        `<li>${p.href && /^https?:/i.test(p.href) ? `<a href="${esc(p.href)}" target="_blank" rel="noopener noreferrer">${esc(p.title)}</a>` : esc(p.title)}${p.sub ? `<span>${esc(p.sub)}</span>` : ""}</li>`).join("");
      const more = list.length > 8 ? `<li class="more">외 ${list.length - 8}건</li>` : "";
      const html = `<div class="smap-pop"><b>📍 ${esc(place || "위치")}</b><ul>${rows}${more}</ul>
        <div class="smap-links"><a href="${esc(kakaoMapUrl(place, lat, lng))}" target="_blank" rel="noopener noreferrer">카카오맵</a>
        <a href="${esc(roadviewUrl(lat, lng))}" target="_blank" rel="noopener noreferrer">👀 로드뷰</a></div></div>`;
      L.marker([lat, lng], { icon }).bindPopup(html, { maxWidth: 280 }).addTo(layer);
    });
    if (bounds.length > 0) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
    else map.setView(SEOUL, 11);
  }

  return <div ref={box} className="smap" role="region" aria-label="서울 지도" />;
}
