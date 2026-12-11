// 부하 테스트용 데이터 — 개발 DB(workspace_dev)에만. 60~70명이 여러 달 쓴 상태를 흉내 낸다.
//   SEED_PW=<테스트 비밀번호> node scripts/seed-load.cjs        넣기 (이미 넣었으면 지우고 다시)
//   node scripts/seed-load.cjs --clean                          넣은 것만 지우기
// 넣은 문서에는 _seed: "load" 표시 · 사람 이메일은 *@load.test · 운영 DB 주소면 바로 멈춘다
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const { MongoClient, ObjectId } = require("mongodb");

const env = fs.readFileSync(path.join(__dirname, "..", ".env.local"), "utf8");
const URI = (env.match(/^MONGODB_URI=(.*)$/m)?.[1] ?? "").trim().replace(/^"|"$/g, "");
const DBN = new URL(URI.replace("mongodb+srv://", "http://")).pathname.slice(1);
if (DBN !== "workspace_dev") { console.error(`개발 DB(workspace_dev)에만 넣어요 — 지금 주소: ${DBN || "(없음)"}`); process.exit(1); }
const CLEAN = process.argv.includes("--clean");
const PW = process.env.SEED_PW;
if (!CLEAN && !PW) { console.error("SEED_PW 환경변수에 테스트 계정 비밀번호를 넣어 주세요."); process.exit(1); }

const SEED = { _seed: "load" };
// 규모 — MEMBERS(과당 과원 수, 기본 5 → 약 70명) · MEMBERS=16이면 과당 19명·약 200명. 일정·예약 등도 사람 수에 맞춰 늘린다
const MEMBERS = Math.max(1, Number(process.env.MEMBERS || 5));
const VICES = MEMBERS >= 10 ? 2 : 1;
const K = (MEMBERS + 2) / 7; // 70명 기준 배수
const COLS = ["users", "categories", "resources", "tasks", "personalevents", "reservations", "directives", "memos", "absences", "events", "minutes", "workreports", "notifications", "notices"];

// 결정적 난수 — 다시 돌려도 같은 데이터
let s0 = 20261211;
const rnd = () => ((s0 = (s0 * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const pickN = (a, n) => { const c = [...a]; const o = []; while (o.length < n && c.length) o.push(c.splice(Math.floor(rnd() * c.length), 1)[0]); return o; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));

const SUR = "김이박최정강조윤장임한오서신권황안송류홍".split("");
const GIV = ["민준", "서연", "지호", "하은", "도윤", "수아", "예준", "지우", "시우", "서윤", "주원", "하린", "지훈", "채원", "건우", "윤서", "현우", "다은", "우진", "소율", "선우", "예린", "연우", "수빈", "정우", "가은", "승민", "나연", "태윤", "유진"];
const KST = 9 * 3600_000, DAY = 86_400_000;
const kstDay = (y, m, d) => new Date(Date.UTC(y, m - 1, d) - KST); // 그날 0시(KST)
const at = (day, h, min = 0) => new Date(day.getTime() + h * 3600_000 + min * 60_000);
const utcDay = (day) => new Date(day.getTime() + KST); // 종일 일정은 UTC 자정에 날짜로

// 과별 일 — 일정 제목·분류
const WORK = {
  "사진과": { cats: [["청년회 촬영", true], ["출사", true], ["편집", false], ["과모임", false], ["회의", false]], jobs: ["예배 촬영", "청년회 스케치", "프로필 촬영", "단체 사진", "행사 스냅", "보정 작업", "셀렉 회의"] },
  "디자인과": { cats: [["포스터 제작", false], ["SNS 디자인", false], ["과모임", false], ["회의", false]], jobs: ["포스터 시안", "카드뉴스", "현수막 디자인", "굿즈 디자인", "PPT 템플릿", "로고 수정"] },
  "문화기획과": { cats: [["행사 기획", false], ["답사", false], ["과모임", false], ["회의", false]], jobs: ["행사 기획안", "장소 답사", "섭외 미팅", "예산 정리", "큐시트 작성", "운영 회의"] },
  "공연예술과": { cats: [["연습", false], ["공연", false], ["과모임", false], ["회의", false]], jobs: ["합창 연습", "뮤지컬 연습", "안무 연습", "공연 리허설", "의상 피팅", "무대 동선"] },
  "방송예술과": { cats: [["중계", true], ["녹화", true], ["과모임", false], ["회의", false]], jobs: ["예배 중계", "스튜디오 녹화", "MC 연습", "대본 회의", "송출 점검"] },
  "음향과": { cats: [["음향 운영", false], ["장비 점검", false], ["과모임", false], ["회의", false]], jobs: ["예배 음향", "행사 음향", "마이크 점검", "믹서 세팅", "녹음 작업"] },
  "미디어음악제작과": { cats: [["녹음", false], ["작곡", false], ["과모임", false], ["회의", false]], jobs: ["찬양 녹음", "편곡 작업", "믹싱", "작곡 회의", "음원 마스터링"] },
  "영상제작과": { cats: [["촬영", true], ["편집", false], ["과모임", false], ["회의", false]], jobs: ["영상 촬영", "스케치 영상", "인터뷰 촬영", "편집 작업", "자막 작업", "색보정"] },
  "문예창작과": { cats: [["원고 작업", false], ["합평", false], ["과모임", false], ["회의", false]], jobs: ["원고 마감", "합평회", "대본 작성", "칼럼 작성", "교정 작업", "소식지 편집"] },
};
const PLACES = ["6층 대성전", "4층 소예배실", "B1 스튜디오", "3층 회의실", "야외 광장", "2층 로비", "5층 연습실", "외부"];
const EQUIP = {
  "사진과": ["캐논 R5", "소니 A7IV", "24-70 렌즈", "70-200 렌즈", "스트로보", "삼각대"],
  "디자인과": ["태블릿", "대형 프린터", "커팅기"],
  "문화기획과": ["무전기 세트", "포디움", "배너 거치대"],
  "공연예술과": ["무선 마이크 A", "무선 마이크 B", "연습실 피아노", "조명 세트"],
  "방송예술과": ["중계 카메라 1", "중계 카메라 2", "스위처", "프롬프터"],
  "음향과": ["디지털 믹서", "메인 스피커", "모니터 스피커", "무선 마이크 세트"],
  "미디어음악제작과": ["녹음 부스", "콘덴서 마이크", "오디오 인터페이스"],
  "영상제작과": ["시네마 카메라", "짐벌", "드론", "LED 조명", "무선 마이크"],
  "문예창작과": ["노트북 1", "노트북 2", "녹음기"],
};

(async () => {
  const c = await MongoClient.connect(URI);
  const db = c.db(DBN);
  // 이전에 넣은 것 지우기
  for (const col of COLS) { const r = await db.collection(col).deleteMany(SEED); if (r.deletedCount) console.log(`지움 ${col} ${r.deletedCount}`); }
  // 기존 행사에 붙였던 할 일 지우기
  await db.collection("events").updateMany({}, { $pull: { items: SEED } });
  if (CLEAN) { await c.close(); console.log("정리 끝"); return; }

  const teams = await db.collection("teams").find({}).toArray();
  const board = teams.find((t) => t.name === "부장단");
  const depts = teams.filter((t) => WORK[t.name]);
  // 모든 과 기능 켜기 (개발 DB)
  await db.collection("teams").updateMany({ _id: { $in: depts.map((t) => t._id) } }, { $set: { features: { pipeline: true, assignments: true, eventPositions: true, stats: true, contests: true }, isActive: true } });

  const hash = await bcrypt.hash(PW, 10);
  const now = new Date();
  const used = new Set((await db.collection("users").find({}).project({ name: 1 }).toArray()).map((u) => u.name));
  const newName = () => { for (;;) { const n = pick(SUR) + pick(GIV); if (!used.has(n)) { used.add(n); return n; } } };

  // ── 사람: 과마다 과장1·부과장1·과원5 (기존 사람 있으면 모자란 만큼), 부장단 +3
  const people = {}; // teamId → [{_id, role, name}]
  const users = [];
  for (const t of depts) {
    const have = await db.collection("users").find({ teamId: t._id, status: "active" }).project({ name: 1, role: 1 }).toArray();
    people[String(t._id)] = [...have];
    const need = { leader: 1, vice_leader: VICES, member: MEMBERS };
    for (const h of have) if (need[h.role]) need[h.role]--;
    for (const [role, n] of Object.entries(need)) for (let i = 0; i < n; i++) {
      const u = { _id: new ObjectId(), ...SEED, email: `load-${t.slug}-${role}-${i}@load.test`, passwordHash: hash, name: newName(), role, teamId: t._id, status: "active", telegramChatId: "", createdAt: now, updatedAt: now };
      users.push(u); people[String(t._id)].push(u);
    }
  }
  const boardRoles = ["manager", "deputy", "secretary", "manager", "deputy", "secretary"];
  for (let i = 0; i < (MEMBERS >= 10 ? 6 : 3); i++) users.push({ _id: new ObjectId(), ...SEED, email: `load-board-${i}@load.test`, passwordHash: hash, name: newName(), role: boardRoles[i], teamId: board._id, status: "active", telegramChatId: "", createdAt: now, updatedAt: now });
  await db.collection("users").insertMany(users);
  const allActive = await db.collection("users").countDocuments({ status: "active" });
  console.log(`사람 +${users.length} (전체 활성 ${allActive}명)`);

  // ── 분류·장비 (기존 과 분류가 없으면)
  const cats = {}; // teamId → [{_id,name,isShoot}]
  const catDocs = [];
  for (const t of depts) {
    const have = await db.collection("categories").find({ teamId: t._id }).toArray();
    cats[String(t._id)] = have.map((x) => ({ _id: x._id, name: x.name, isShoot: !!x.isShoot }));
    for (const [name, shoot] of WORK[t.name].cats) {
      if (have.some((x) => x.name === name)) continue;
      const d = { _id: new ObjectId(), ...SEED, name, color: pick(["#3182f6", "#f04452", "#12b3a6", "#8b5cf6", "#f59e0b", "#64748b"]), isActive: true, isShoot: shoot, steps: name.includes("디자인") || name.includes("포스터") ? ["시안", "검토", "수정", "확정", "납품"] : [], teamId: t._id, createdAt: now, updatedAt: now };
      catDocs.push(d); cats[String(t._id)].push({ _id: d._id, name, isShoot: shoot });
    }
  }
  if (catDocs.length) await db.collection("categories").insertMany(catDocs);
  const res = {}; const resDocs = [];
  for (const t of depts) {
    const have = await db.collection("resources").find({ ownerTeamId: t._id }).project({ _id: 1 }).toArray();
    res[String(t._id)] = have.map((x) => x._id);
    if (have.length >= 3) continue;
    for (const name of EQUIP[t.name]) { const d = { _id: new ObjectId(), ...SEED, name, category: "etc", categoryId: null, ownerTeamId: t._id, isActive: true, status: "available", createdAt: now, updatedAt: now }; resDocs.push(d); res[String(t._id)].push(d._id); }
  }
  if (resDocs.length) await db.collection("resources").insertMany(resDocs);
  console.log(`분류 +${catDocs.length} · 장비 +${resDocs.length}`);

  // ── 일정: 2026-10-01 ~ 2027-02-28, 과마다 평일 하루 1~2건 + 주말 행사
  const tasks = [];
  const from = kstDay(2026, 10, 1), to = kstDay(2027, 3, 1);
  for (const t of depts) {
    const ps = people[String(t._id)];
    const leaders = ps.filter((p) => p.role === "leader" || p.role === "vice_leader");
    for (let day = from; day < to; day = new Date(day.getTime() + DAY)) {
      const dow = utcDay(day).getUTCDay();
      const n = Math.round((dow === 0 ? int(1, 3) : int(0, 2)) * Math.sqrt(K)); // 사람이 늘면 일정도 (과모임 등은 그대로라 제곱근)
      for (let i = 0; i < n; i++) {
        const cat = pick(cats[String(t._id)]);
        const allDay = rnd() < 0.25;
        const h = int(9, 20);
        const start = allDay ? utcDay(day) : at(day, h, pick([0, 30]));
        const end = allDay ? new Date(utcDay(day).getTime() + DAY - 1) : at(day, h + int(1, 3), 0);
        const past = end < now;
        const assignees = pickN(ps, int(0, 3)).map((p) => p._id);
        const r = rnd();
        const certainty = r < 0.08 ? "tentative" : r < 0.11 ? "proposed" : "confirmed";
        const meeting = /모임|회의/.test(cat.name);
        const targets = meeting && rnd() < 0.6 ? ps.map((p) => p._id) : [];
        tasks.push({
          ...SEED, title: cat.name.includes("모임") || cat.name.includes("회의") ? `${t.name} ${cat.name}` : `${pick(WORK[t.name].jobs)}${rnd() < 0.3 ? ` ${int(1, 5)}차` : ""}`,
          description: rnd() < 0.3 ? "준비물·연락처는 단톡 공지 참고" : "", teamIds: rnd() < 0.06 ? [t._id, pick(depts)._id] : [t._id],
          categoryId: cat._id, assignees, createdBy: pick(leaders)._id, startDate: start, endDate: end, allDay,
          status: past ? (rnd() < 0.85 ? "done" : "hold") : rnd() < 0.15 ? "in_progress" : "todo", priority: pick(["normal", "normal", "high", "low"]),
          tags: [], location: rnd() < 0.6 ? pick(PLACES) : "", certainty, deletedAt: null,
          pipeline: cat.isShoot ? { on: true } : undefined,
          rsvp: targets.length ? { on: true, kind: "meeting", deadline: new Date(start.getTime() - DAY), targets, responses: past || rnd() < 0.5 ? pickN(targets, int(1, targets.length)).map((u) => ({ userId: u, status: pick(["yes", "yes", "yes", "no", "maybe"]), reason: "", at: now })) : [] } : undefined,
          createdAt: now, updatedAt: now,
        });
      }
    }
  }
  for (const x of tasks) { if (!x.pipeline) delete x.pipeline; if (!x.rsvp) delete x.rsvp; }
  await db.collection("tasks").insertMany(tasks);
  console.log(`일정 +${tasks.length}`);

  // ── 개인 일정: 사람마다 15건
  const pev = [];
  for (const u of users) for (let i = 0; i < 15; i++) {
    const day = new Date(from.getTime() + int(0, 150) * DAY), h = int(8, 21);
    pev.push({ ...SEED, userId: u._id, title: pick(["개인 약속", "병원", "스터디", "알바", "가족 모임", "운동", "수업"]), startDate: at(day, h), endDate: at(day, h + int(1, 3)), allDay: false, createdAt: now, updatedAt: now });
  }
  await db.collection("personalevents").insertMany(pev);

  // ── 장비 예약: 과마다 80건
  const resv = [];
  for (const t of depts) for (let i = 0; i < Math.round(80 * K); i++) {
    const day = new Date(from.getTime() + int(0, 150) * DAY), h = int(8, 18), startAt = at(day, h), endAt = at(day, h + int(2, 8));
    resv.push({ ...SEED, resourceId: pick(res[String(t._id)]), reservedBy: pick(people[String(t._id)])._id, teamId: t._id, startAt, endAt, status: endAt < now ? (rnd() < 0.9 ? "returned" : "cancelled") : "booked", purpose: "", createdAt: now, updatedAt: now });
  }
  await db.collection("reservations").insertMany(resv);

  // ── TODO: 과마다 12건 (과장 → 과원), 부장단 → 과장 10건
  const dirs = [];
  for (const t of depts) {
    const ps = people[String(t._id)], lead = ps.find((p) => p.role === "leader") ?? ps[0];
    for (let i = 0; i < Math.round(12 * K); i++) {
      const to2 = pickN(ps.filter((p) => p !== lead), int(1, 4));
      const done = rnd() < 0.5;
      dirs.push({ ...SEED, title: pick(["자료 정리", "SNS 업로드", "장비 점검", "보고서 작성", "섭외 연락", "결과물 납품", "매뉴얼 작성"]), body: "", teamId: t._id, createdBy: lead._id, dueDate: new Date(now.getTime() + int(-20, 30) * DAY), priority: pick(["normal", "high", "low"]), status: done ? "done" : pick(["todo", "in_progress", "review"]), kind: "delegate", assignments: to2.map((p) => ({ _id: new ObjectId(), userId: p._id, note: "", done, doneAt: done ? now : null, readAt: rnd() < 0.7 ? now : null })), createdAt: new Date(now.getTime() - int(0, 40) * DAY), updatedAt: now });
    }
  }
  const boardUsers = users.filter((u) => String(u.teamId) === String(board._id));
  for (let i = 0; i < 10; i++) {
    const t = pick(depts), lead = people[String(t._id)].find((p) => p.role === "leader");
    dirs.push({ ...SEED, title: pick(["연말 행사 준비 현황 보고", "예산안 제출", "인원 현황 정리", "행사 사진 공유"]), body: "", teamId: t._id, createdBy: pick(boardUsers)._id, dueDate: new Date(now.getTime() + int(-5, 20) * DAY), priority: "high", status: pick(["todo", "in_progress", "done"]), kind: "delegate", assignments: [{ _id: new ObjectId(), userId: lead._id, note: "", done: false, doneAt: null, readAt: null }], createdAt: now, updatedAt: now });
  }
  await db.collection("directives").insertMany(dirs);

  // ── 확인 필요 메모·부재
  const allP = Object.values(people).flat();
  const memos = Array.from({ length: Math.round(60 * K) }, () => { const a = pick(allP); return { ...SEED, kind: pick(["check", "discuss", "decide"]), text: pick(["대관 시간 확인 필요", "예산 초과 여부 논의", "MC 섭외 결정", "장비 대여 가능 여부", "리허설 일정 조율"]), askUserId: rnd() < 0.6 ? pick(allP)._id : null, createdBy: a._id, eventId: null, dueDate: rnd() < 0.5 ? new Date(now.getTime() + int(-3, 14) * DAY) : null, visibility: pick(["me", "leads", "all"]), status: rnd() < 0.4 ? "resolved" : "open", createdAt: now, updatedAt: now }; });
  await db.collection("memos").insertMany(memos);
  const abs = Array.from({ length: Math.round(50 * K) }, () => { const u = pick(allP); const d = utcDay(new Date(from.getTime() + int(0, 150) * DAY)); return { ...SEED, userId: u._id, teamId: u.teamId, type: pick(["vacation", "half_am", "business", "training"]), startDate: d, endDate: new Date(d.getTime() + int(0, 3) * DAY), note: "", createdBy: u._id, createdAt: now, updatedAt: now }; });
  await db.collection("absences").insertMany(abs);

  // ── 행사: 전 과 합류 큰 행사 4개 + 과별 작은 행사 9개, 과마다 할 일
  const evs = [];
  const bigNames = ["2027 신년 감사 예배", "청년회 겨울 수련회", "문화부 정기 공연", "3월 새가족 환영회"];
  for (let i = 0; i < 13; i++) {
    const big = i < 4;
    const joined = big ? depts : pickN(depts, int(1, 2));
    const day = kstDay(2027, int(1, 3), int(1, 28));
    const items = [];
    for (const t of joined) for (let k = 0; k < (big ? 8 : 5); k++) {
      const a = pick(people[String(t._id)]);
      items.push({ _id: new ObjectId(), ...SEED, title: `${pick(WORK[t.name].jobs)} 준비`, status: pick(["todo", "todo", "doing", "done", "review", "hold"]), teamId: t._id, assigneeId: rnd() < 0.8 ? a._id : null, ownerId: null, createdBy: a._id, visibility: rnd() < 0.85 ? "all" : pick(["leads", "me"]), dueDate: new Date(day.getTime() - int(1, 40) * DAY), note: "" });
    }
    evs.push({ ...SEED, title: big ? bigNames[i] : `${joined[0].name} ${pick(["발표회", "워크숍", "전시", "정기 모임"])}`, teamIds: joined.map((t) => t._id), eventDate: day, location: pick(PLACES), items, milestones: [{ _id: new ObjectId(), title: "기획안 확정", offset: -30, done: false }, { _id: new ObjectId(), title: "리허설", offset: -2, done: false, mtype: "rehearsal" }], program: [], positions: [], docs: [], files: [], type: big ? "gathering" : "", stage: "prep", createdBy: users[0]._id, closedAt: null, deletedAt: null, createdAt: now, updatedAt: now });
  }
  await db.collection("events").insertMany(evs);

  // ── 회의록·주간 보고·알림
  const mins = Array.from({ length: Math.round(40 * K) }, () => { const t = pick(depts), u = pick(people[String(t._id)]); return { ...SEED, title: `${t.name} 정기 회의`, date: new Date(from.getTime() + int(0, 70) * DAY), teamId: t._id, attendeeIds: pickN(people[String(t._id)], 4).map((p) => p._id), sections: [{ title: "안건", body: "· 연말 행사 준비\n· 장비 점검" }, { title: "결정 사항", body: "· 다음 주까지 시안" }], todos: [], createdBy: u._id, createdAt: now, updatedAt: now }; });
  await db.collection("minutes").insertMany(mins);
  const reps = [];
  for (const u of allP) for (const p of ["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"]) if (rnd() < 0.7) reps.push({ ...SEED, kind: "weekly", period: p, userId: u._id, teamId: u.teamId, role: u.role, sections: [{ title: "지난주 진행사항", body: "- 촬영 2건\n- 회의 1건" }, { title: "금주 진행예정사항", body: "1. 연말 행사\n- 리허설" }], createdAt: now, updatedAt: now });
  await db.collection("workreports").insertMany(reps);
  const notis = [];
  for (const u of users) for (let i = 0; i < 30; i++) notis.push({ ...SEED, userId: u._id, type: "assign", title: pick(["새 담당 업무", "마감 임박", "TODO 도착", "참석 확인 요청"]), body: "", link: "/calendar", read: rnd() < 0.7, createdAt: new Date(now.getTime() - int(0, 40) * DAY) });
  await db.collection("notifications").insertMany(notis);

  console.log(`개인 일정 +${pev.length} · 예약 +${resv.length} · TODO +${dirs.length} · 메모 +${memos.length} · 부재 +${abs.length} · 행사 +${evs.length} · 회의록 +${mins.length} · 주간 보고 +${reps.length} · 알림 +${notis.length}`);
  await c.close();
})().catch((e) => { console.error(e); process.exit(1); });
