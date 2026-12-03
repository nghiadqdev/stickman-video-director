# Stickman Studio — Kế hoạch triển khai

> **Trạng thái:** bản kế hoạch, chưa code.
> **Ngày:** 2026-11-18
> **Phạm vi:** thêm một web app local vào repo này, không sửa `skills/directing-stickman-videos/`.

---

## 1. Tóm tắt

Xây **Stickman Studio**: web app chạy local (`http://127.0.0.1:7777`) cho phép:

1. Nhập kịch bản tiếng Việt, tự tách thành cue/cảnh.
2. Gán vai, chọn giọng VieNeu cho từng nhân vật (có nghe thử).
3. Bấm tạo → app tự chạy: TTS → ghép audio → sinh manifest → render → MP4.
4. Xem preview, **tự duyệt**, sửa từng câu/từng cảnh, rồi render full.

**Giá trị cốt lõi:** dùng lại renderer + validator của skill (đã có sẵn, đã test), chỉ viết phần "auto-assembly" còn thiếu.

**Không làm:** không sinh hình bằng AI (giai đoạn 1), không tự đánh giá thẩm mỹ thay người, không sửa file trong `skills/`.

---

## 2. Quyết định đã chốt

| Hạng mục | Quyết định | Lý do |
|---|---|---|
| Style | **B1** landscape 16:9 (B2 để sau) | B1 có sẵn pose atlas + 8 prop; B2 không có asset kit |
| Preview | **30 giây** | Người dùng chốt; trần kỹ thuật là 60s |
| Nhạc nền | **Không** (chỉ SFX procedural) | Người dùng chốt; ghi rõ trong checkpoint là omission có chủ ý |
| Upload ảnh | **Không** (MVP) | Người dùng chốt; dùng asset bundled |
| Ngôn ngữ UI | **Tiếng Việt toàn bộ** | Người dùng chốt |
| Font tiếng Việt | **Playpen Sans** (static Regular + Bold) | Đã test: 0 glyph thiếu, OFL, gần Caveat |
| TTS | **VieNeu v3 Turbo** local, server OpenAI-compatible | Miễn phí, 25 giọng, clone được |
| Hình ảnh | Asset có sẵn trong `assets/b1/` + nền vẽ bằng code | Không tốn phí |
| Chuyển động | Keyframe có sẵn của renderer + motion scheduler | Không cần AI |
| Duyệt | Preview ≤ 60s → user bấm duyệt → full render | Khớp gate của skill |
| Web stack | Node `http` + HTML/CSS/JS thuần, không bundler | Ít lỗi build, chạy ngay |
| Queue | 1 job/lúc, render chạy child process | Render đã có lock riêng |
| Review độc lập | App là `author`, user là `reviewer: human` | Trung thực, không tự chấm |

**Ghi chú về nhạc nền:** skill mặc định thêm nhạc cho B1–B4 theo completeness gate, nhưng cho phép người dùng chủ động bỏ. Plan này bỏ nhạc theo yêu cầu, nên:
- `project.json` **không** có trường `music`.
- Chỉ dùng SFX procedural của runtime (`tap, paper, pop, chime, jingle`), gain ≤ 0.3.
- Ghi vào `checkpoint.json`: `"music_omitted_by_user": true` để sau này không bị coi là thiếu sót.
- Không tự thêm nhạc tải từ Internet (rủi ro bản quyền).

---

## 3. Ràng buộc cứng đọc từ code (bắt buộc tuân thủ)

Đây là các giới hạn **thật** trong `skills/directing-stickman-videos/scripts/`. Vi phạm là `validate`/`render` throw ngay.

| # | Ràng buộc | Nguồn |
|---|---|---|
| C1 | `width`/`height` số nguyên chẵn 256–3840; `fps` 12–60 | `autopilot-core.mjs:113` |
| C2 | `voice` chỉ nhận `path/lead/tail/contains_sfx` — **cấm đổi tốc độ** | `:115` |
| C3 | `lead`/`tail` trong 0–5s | `:123` |
| C4 | Shots phải **liền mạch**, sai số ≤ 0.002s, không âm | `:151` |
| C5 | Shot cuối phải kết thúc tại `voice + lead + tail`, sai số ≤ 0.06s | `:188` |
| C6 | Caption phải **tăng dần, không chồng lấn** | `:195` |
| C7 | Caption ≤ 240 ký tự; text layer ≤ 400 ký tự | `:197`, `:171` |
| C8 | Layer B1 chỉ: `image, pose, text, line, arrow, underline` | `:146` |
| C9 | `pose` chỉ B1, index nguyên 0–2 | `:170` |
| C10 | Ảnh phải PNG/JPEG, đường dẫn local; `@b1/...` hợp lệ | `:169` |
| C11 | `keys[].t` phải tăng dần; `alpha`/`progress` trong 0–1 | `:178` |
| C12 | **Mỗi cửa sổ 2.5s phải có chuyển động cục bộ ≥ 8 px** | `b-style-quality.mjs:76,109` |
| C13 | Layer chuyển động phải có `id` duy nhất toàn project + `motion.role` + `motion.reason` | `:48-50` |
| C14 | Text/shadow/camera/full-frame transform **không tính** là chuyển động | `:51-58` |
| C15 | Đổi `captionFont`/`captionSize` phải có `caption_override` + lý do + user approval | `:36-39` |
| C16 | `language_fallback` chỉ hợp lệ khi font mặc định **thật sự thiếu glyph** | `:44` |
| C17 | Preview tối đa **60 giây** | `autopilot.mjs:68` |
| C18 | `output/` không được chứa symlink; input không được nằm trong `output/` | `:206-215` |
| C19 | Project phải nằm **ngoài** thư mục skill | `autopilot.mjs:52` |
| C20 | `render` có `render.lock` chống chạy song song | `autopilot-render.mjs:277` |
| C21 | Không có frame cache — crash giữa chừng phải render lại từ đầu | `autopilot-render.mjs:237` |
| C22 | B1 cần 4 file reference có hash cố định, **không được sửa** | `b-style-reference-review.mjs:76-87` |
| C23 | Caption B1 landscape mặc định = NotoSans, size 34 | `b-style-quality.mjs:24`, `b-style-portrait.mjs:39` |
| C24 | Text layer dùng `project.font` (mặc định Caveat) | `autopilot-core.mjs:51` |

**Hệ quả trực tiếp:**
- C12 buộc phải có **motion scheduler** — đây là phần khó nhất, không thể bỏ qua.
- C21 buộc phải chia chương với video dài.
- C23 nghĩa là caption tiếng Việt landscape **đã an toàn** (NotoSans đủ dấu), chỉ text/title cần font mới.
- C24 + font thiếu dấu → phải set `project.font` = Playpen Sans.

---

## 4. Kiến trúc

```
stickman-video-director/
├── skills/directing-stickman-videos/      # KHÔNG SỬA
├── app/                                    # MỚI
│   ├── package.json                        # engines >=20, deps: không (dùng built-in)
│   ├── fonts/
│   │   ├── PlaypenSans-Regular.ttf
│   │   ├── PlaypenSans-Bold.ttf
│   │   └── OFL.txt
│   ├── server/
│   │   ├── index.mjs          # HTTP + route + SSE
│   │   ├── store.mjs          # state JSON, atomic write
│   │   ├── jobs.mjs           # queue 1 job, cancel, resume
│   │   ├── text.mjs           # normalize + cue split + validate
│   │   ├── tts.mjs            # VieNeu client + cache
│   │   ├── audio.mjs          # probe, trim, concat, resample
│   │   ├── planner.mjs        # cue → shot, timing, chapter
│   │   ├── manifest.mjs       # sinh project.json
│   │   ├── motion.mjs         # motion scheduler (C12)
│   │   ├── glyphs.mjs         # preflight font coverage
│   │   ├── render-worker.mjs  # child process gọi render()
│   │   ├── errors.mjs         # error map + auto-fix
│   │   ├── srt.mjs            # xuất .srt/.vtt
│   │   └── tts-smoke.mjs      # CLI kiểm tra TTS độc lập
│   ├── web/
│   │   ├── index.html
│   │   ├── app.js
│   │   └── style.css
│   └── data/                  # gitignored
├── docs/plans/2026-11-18-stickman-studio.md
├── scripts/setup-vieneu.sh    # MỚI (cài VieNeu)
└── tools/font-coverage.py     # MỚI (kiểm tra glyph, gọi từ preflight)
```

Project do app tạo ra (ngoài repo hoặc trong `app/data/`):

```
app/data/<projectId>/
├── script.json          # nguồn đã duyệt
├── narration.wav        # track liên tục 48k mono
├── audio/lines/*.wav    # cache theo hash
├── audio/clips/*.wav    # voice clone tham chiếu
├── captions.json
├── project.json         # manifest v1
├── approvals.json       # fingerprint + thời điểm user duyệt
├── checkpoint.json      # tiến độ, stage
└── output/
    ├── preview.mp4
    ├── film.mp4
    ├── captions.srt
    └── render-report.json
```

---

## 5. Data model

### 5.1 `script.json`

```json
{
  "schema": 1,
  "project_id": "2026-11-18-why-we-procrastinate",
  "title": "Vì sao ta trì hoãn",
  "style": "B1",
  "ratio": "16:9",
  "language": "vi",
  "font": "fonts/PlaypenSans-Regular.ttf",
  "voices": {
    "narrator": {"id": "Mai Anh", "source": "preset"},
    "mei": {"id": "clone_mei", "source": "clone", "clip": "audio/clips/mei-ref.wav"}
  },
  "cues": [
    {"index": 0, "speaker": "narrator", "text": "Bạn có bao giờ tự hỏi...", "emotion": null}
  ]
}
```

**Bất biến:**
- `cues[].index` liên tục từ 0.
- `speaker` phải có trong `voices`.
- `text` đã normalize NFC, ≤ 240 ký tự (caption), không rỗng.

### 5.2 `project.json` (sinh tự động)

Theo đúng schema v1, các trường bắt buộc:
`version, style, width, height, fps, voice{path,lead,tail}, captions[], shots[], sfx[]`.

Timing:
- `shot.start = 0`, `shot.end = duration`.
- `caption.start/end` = thời điểm thật trong `narration.wav` (đã cộng `lead`).
- Mọi shot/caption phải khớp C4/C5/C6.

### 5.3 `approvals.json`

```json
{
  "fingerprint": "sha256(...)",
  "approved_at": "2026-11-18T10:00:00Z",
  "scope": {"kind": "preview", "seconds": 30},
  "reviewer": {"id": "nghia", "kind": "human", "independent": true},
  "notes": "Đã xem, giọng ổn, cảnh 3 hơi nhanh"
}
```

---

## 6. Pipeline chi tiết

### Stage 0 — Preflight (chặn sớm, không tốn CPU)

```
checkNode()        >= 20
checkFfmpeg()      ffmpeg -version, ffprobe -version
checkSkill()       resolve skills/directing-stickman-videos/scripts/autopilot.mjs
checkFonts()       PlaypenSans Regular/Bold tồn tại + parse được
checkGlyphs()      mọi ký tự trong cues có trong font (text) và NotoSans (caption)
checkVieneu()      GET /health, GET /v1/voices
checkVoices()      mọi voice id trong script có trong danh sách
checkDisk()        còn ≥ 3GB
checkPort()        chọn port trống
```

Mỗi check trả `{ok, code, message, fix}`. Không pass hết thì **không cho bấm tạo**.

### Stage 1 — Text normalize & cue split

1. Unicode **NFC** (bắt buộc — tiếng Việt dựng sẵn vs tổ hợp).
2. Xoá zero-width, NBSP, markdown (`*`, `#`, `>`, bullet), emoji (trừ `[cười]` hợp lệ).
3. Chuẩn hoá nháy: `“ ” ‘ ’` → `" '`.
4. Tách cue theo thứ tự ưu tiên: dấu kết câu `. ! ?` → `;` → `,` → giới hạn 12 từ.
5. Không để cue < 3 từ (gộp với cue trước nếu cùng speaker).
6. Cảnh báo (không chặn) nếu cue > 12 từ, có số/viết tắt, hoặc trộn tiếng Anh.

**Lỗ hổng đã biết:** tách theo dấu phẩy có thể cắt giữa cụm danh từ. Giải pháp: danh sách từ nối không được đứng đầu/cuối cue (`và, nhưng, vì, nên, rằng, là, của, với, để`).

### Stage 2 — TTS

- Gọi **theo từng cue** (không theo câu) → có timing chính xác, không cần Whisper.
- Cache key: `sha256(normalizedText + voiceId + model + sampleRate + serverVersion)`.
- Lưu `audio/lines/<hash>.wav`, kèm `<hash>.json` chứa duration + text.
- Serialize request (CPU chỉ 1–2 stream). Retry 429 với backoff 1s/2s/4s, tối đa 3 lần.
- Sau khi nhận WAV:
  1. `ffmpeg -i raw.wav -af silenceremove=start_periods=1:start_silence=0.05:start_threshold=-45dB`
  2. Trim đầu/cuối, giữ ≤ 120ms silence.
  3. Resample `-ar 48000 -ac 1 -c:a pcm_s16le`.
  4. `ffprobe` lấy duration; nếu `< 0.3s` hoặc RMS < ngưỡng → đánh dấu lỗi.
- Voice clone: upload 3–8s → `POST /v1/voices` (multipart). **Lưu ý: enrollment chỉ trong RAM** → phải enroll lại mỗi lần server restart; app lưu clip + hash và tự enroll khi start.

### Stage 3 — Ghép audio + timing

```
cursor = lead (mặc định 0)
for cue in cues:
    start = cursor
    end = start + duration(cue)
    cursor = end + gap(cue.speaker, next.speaker)
narration.wav = concat([silence(lead), cue0, silence(gap), cue1, ...])
tail  = 0.35
shot cuối kết thúc tại narrationDuration + tail
```

- Gap: cùng speaker 140ms, khác speaker 320ms, sau câu hỏi 450ms.
- Dùng `concat` demuxer với file WAV cùng format, hoặc sinh silence bằng `anullsrc`.
- **Không** dùng `-shortest`, **không** đổi tốc độ.
- Sau khi ghép: `ffprobe` kiểm tra duration thật, dùng số đó (không dùng số tính tay).

### Stage 4 — Planner (cue → shot)

Quy tắc MVP: **1 cue = 1 shot** (B1 cho phép shot dài; gate là chuyển động, không phải độ dài).

Nhưng để tránh nhàm chán và giữ "meaningful change every 2–3s":
- Cue < 2.5s → 1 shot.
- Cue ≥ 2.5s → chia shot theo mốc `2.0s`, nhưng **không cắt caption**.
- Mỗi shot có:
  - 1 lớp nền (rect/code-drawn paper) — không tính là chuyển động.
  - 1 lớp `pose` hoặc `image` nhân vật.
  - 1 lớp `text` tiêu đề ngắn (tuỳ chọn, không phải caption).
  - 1 lớp prop với motion (xem Stage 5).
  - Caption do renderer vẽ, **không** phải layer.

### Stage 5 — Motion scheduler (bắt buộc, C12–C14)

Với mỗi shot:

1. Chọn `motionLayer`:
   - Ưu tiên prop (image nhỏ), fallback pose.
   - `id = "m-<shotIndex>-<propId>"` — duy nhất toàn project.
   - `motion = {role: "prop" | "actor", reason: "<lý do gắn với nghĩa câu>"}`.
2. Bảo đảm `w` của layer ≤ 45% chiều rộng (tránh bị coi là full-frame).
3. Keys:
   - `t=0`: vị trí gốc, `alpha: 0`
   - `t=0.35`: vào vị trí, `alpha: 1`
   - Cứ mỗi ≤ 2.0s thêm 1 key dịch `x` ≥ 24 design units (≥ 24px ở 1280) hoặc `angle` ≥ 0.06 rad.
   - Kết thúc bằng key ổn định.
4. Nếu shot < 2.5s: chỉ cần 1 lần dịch ≥ 24 units.
5. **Kiểm chứng**: sau render, đọc `motion_intervals` trong report; nếu interval nào `changed_pixels < 8` → tăng biên độ và render lại.

Bảng chọn prop theo nghĩa (đơn giản, tất định):

| Từ khoá trong cue | Prop |
|---|---|
| ý tưởng, nghĩ, sáng kiến | `idea-bulb-crayon.png` |
| thời gian, lịch, deadline | `calendar-crayon.png` |
| quay, video, kênh | `camera-handdrawn.png` / `youtube-crayon.png` |
| viết, kịch bản, ghi chú | `script-page-crayon.png` / `idea-note-crayon.png` |
| mở, chia sẻ, cộng đồng | `open-source-crayon.png` |
| quay phim, hành động | `clapper-crayon.png` |
| mặc định | `idea-note-crayon.png` |

### Stage 6 — Manifest + validate loop

```
build() → write project.json → node .../autopilot.mjs validate DIR
   ├─ ok → preview
   └─ error → errors.mjs map → auto-fix (tối đa 3 vòng) → validate lại
                              └─ vẫn lỗi → trả lỗi rõ ràng cho UI
```

Auto-fix theo lỗi (xem §8).

### Stage 7 — Render

- Preview: `render(p, {full:false, seconds:30})` → `output/preview.mp4`.
- Full: `render(p, {full:true})` → `output/film.mp4`.
- Chạy trong **child process** (`render-worker.mjs`) + đọc stdout JSON line để báo tiến độ.
- Trước khi full render: kiểm tra `approvals.json` khớp `p.fingerprint`.
- Sau render: kiểm tra file tồn tại, `ffprobe` duration ≈ `p.duration`, có audio stream, kích thước hợp lý.

### Stage 8 — Xuất phụ đề

- Sinh `captions.srt` từ `p.captions` (UTF-8, LF, không BOM).
- `captions.vtt` tuỳ chọn.
- Kiểm tra: không dòng nào > 42 ký tự (trừ khi tiếng Việt cần), không overlap.

---

## 7. Font tiếng Việt

### 7.1 Đã xác minh

```
Caveat.ttf        thiếu 80 glyph tiếng Việt
ArchivoBlack.ttf  thiếu 92
Anton.ttf         ĐỦ (kiểm tra lại 2026-11-18)
NotoSans.ttf      đủ
Nunito.ttf        đủ
PlaypenSans       đủ (đã test)
```

### 7.2 Cài đặt

```bash
# tải từ Google Fonts (OFL 1.1)
curl -L -o /tmp/PlaypenSans.ttf \
  'https://raw.githubusercontent.com/google/fonts/main/ofl/playpensans/PlaypenSans%5Bwght%5D.ttf'

# tạo static instance (variable font không ổn định trong @napi-rs/canvas)
python3 -m venv /tmp/fontvenv && /tmp/fontvenv/bin/pip install fonttools
/tmp/fontvenv/bin/fonttools varLib.instancer /tmp/PlaypenSans.ttf wght=400 \
  -o app/fonts/PlaypenSans-Regular.ttf
/tmp/fontvenv/bin/fonttools varLib.instancer /tmp/PlaypenSans.ttf wght=700 \
  -o app/fonts/PlaypenSans-Bold.ttf
```

- Kèm `OFL.txt` (bắt buộc theo license).
- Trong `project.json`: `"font": "<absolute>/app/fonts/PlaypenSans-Regular.ttf"`.
- **Landscape B1**: caption vẫn dùng NotoSans (C23) → không cần `caption_override`.
- **Portrait B1** (nếu làm sau): caption dùng `project.font` → phải thêm
  `"caption_override": {"kind":"language_fallback","language":"vi","reason":"Caveat lacks Vietnamese glyphs","user_approval":"..."}` (C15/C16).

### 7.3 Preflight glyph

`glyphs.mjs`:
- Parse TTF (`fontkit`? không — tránh dep; dùng cách đọc `cmap` tối giản hoặc gọi Python fontTools một lần rồi cache JSON).
- Quyết định: **script Python nhỏ** `tools/font-coverage.py` xuất JSON `{font, missing:[...]}`; app gọi 1 lần lúc preflight, cache theo hash file.
- Chặn render nếu thiếu, báo đúng ký tự + cue nào.

---

## 8. Danh mục lỗi & cách xử lý

### 8.1 Lỗi đầu vào

| Mã | Tình huống | Phát hiện | Xử lý | Thông báo |
|---|---|---|---|---|
| E-INPUT-01 | Kịch bản rỗng | `cues.length === 0` | Chặn | "Chưa có nội dung để tạo video." |
| E-INPUT-02 | Toàn khoảng trắng/ký tự lạ | normalize xong rỗng | Chặn | "Kịch bản không có chữ." |
| E-INPUT-03 | Cue > 240 ký tự | đếm sau normalize | Tự tách tại dấu phẩy gần nhất | "Câu quá dài, đã tự tách thành N phần." |
| E-INPUT-04 | Cue < 3 từ | đếm từ | Gộp cue kề cùng speaker | im lặng |
| E-INPUT-05 | Không có prefix speaker | regex `^\s*[A-Za-zÀ-ỹ][\w ]{0,20}:` | Mặc định `narrator` | "Không thấy phân vai, dùng 1 giọng kể." |
| E-INPUT-06 | Speaker lạ | không có trong `voices` | Chặn + gợi ý tạo | "Nhân vật 'Mai' chưa có giọng." |
| E-INPUT-07 | Trùng index/id | so sánh | Đánh số lại | im lặng |
| E-INPUT-08 | Unicode tổ hợp (NFD) | `text !== text.normalize('NFC')` | Normalize | im lặng |
| E-INPUT-09 | Emoji/markdown/ký tự trang trí | regex | Xoá, log | "Đã bỏ N ký tự định dạng." |
| E-INPUT-10 | Chữ số/viết tắt (`TP.HCM`, `2026`) | regex | Giữ, cảnh báo | "Kiểm tra cách đọc số/tên riêng." |
| E-INPUT-11 | Trộn tiếng Anh nhiều | tỉ lệ từ ASCII | Cảnh báo | "Có đoạn tiếng Anh, giọng Việt có thể đọc lơ." |
| E-INPUT-12 | Kịch bản > 8000 từ | đếm | Cảnh báo + đề nghị chia chương | "Video sẽ dài ~1 giờ." |
| E-INPUT-13 | Có timestamp/SRT dán vào | regex `\d\d:\d\d:\d\d` | Hỏi: bỏ timestamp? | "Đã bỏ timestamp." |

### 8.2 Lỗi font

| Mã | Tình huống | Phát hiện | Xử lý |
|---|---|---|---|
| E-FONT-01 | Thiếu file font | `existsSync` | Chặn + lệnh tải |
| E-FONT-02 | Font không parse được | Python exit ≠ 0 | Chặn |
| E-FONT-03 | Thiếu glyph tiếng Việt | coverage check | Chặn, liệt kê ký tự + cue |
| E-FONT-04 | Variable font không load | canvas `loadImage`/font fallback | Dùng static instance |
| E-FONT-05 | Sai đường dẫn tương đối | `mediaPath` throw | Resolve tuyệt đối trước khi ghi manifest |

### 8.3 Lỗi TTS

| Mã | Tình huống | Phát hiện | Xử lý |
|---|---|---|---|
| E-TTS-01 | Server không chạy | `GET /health` fail | Chặn, hiện lệnh khởi động |
| E-TTS-02 | Sai URL/port | fetch ECONNREFUSED | Đọc `VIENEU_URL`, cho sửa trong Settings |
| E-TTS-03 | Voice không tồn tại | so với `GET /v1/voices` | Chặn, liệt kê giọng hợp lệ |
| E-TTS-04 | Clone bị mất sau restart | `POST /v1/voices` 409/400, hoặc voice list thiếu | Tự enroll lại từ `audio/clips/*` |
| E-TTS-05 | Tên clone trùng giọng built-in | HTTP 409 | Yêu cầu đổi tên (`mei_1`) |
| E-TTS-06 | Clip clone sai định dạng/kích thước | validate MIME + ≤ 20MB | Chặn trước khi upload |
| E-TTS-07 | 429 quá tải | HTTP 429 | Retry backoff 1/2/4s, tối đa 3 |
| E-TTS-08 | 500/503 engine chết | HTTP 5xx | Báo + gợi ý restart server |
| E-TTS-09 | Timeout | AbortSignal 120s | Retry 1 lần, rồi báo |
| E-TTS-10 | WAV header sai (streaming) | `ffprobe` duration `N/A` hoặc 0 | Re-mux `ffmpeg -c:a pcm_s16le` |
| E-TTS-11 | Sample rate khác 48k | `ffprobe` | Resample |
| E-TTS-12 | Audio rỗng/im lặng | duration < 0.3s hoặc RMS thấp | Retry 1 lần, rồi đánh dấu cue lỗi |
| E-TTS-13 | Audio bị cắt cụt | duration < 0.6 × ước lượng (số từ / 3.2) | Cảnh báo + cho nghe lại |
| E-TTS-14 | Watermark | luôn bật mặc định | Ghi chú; cho tắt bằng `VIENEU_WATERMARK=0` |
| E-TTS-15 | Hết dung lượng khi ghi | ENOSPC | Dừng job, báo dung lượng |
| E-TTS-16 | Hai request cùng hash | race | Lock theo hash + `wx` flag |
| E-TTS-17 | Text quá dài 1 request | > 20000 ký tự | Chia cue (đã làm ở Stage 1) |

### 8.4 Lỗi timing/audio

| Mã | Tình huống | Phát hiện | Xử lý |
|---|---|---|---|
| E-TIME-01 | Duration lệch tính tay | `ffprobe` khác `sum()` | Luôn dùng số `ffprobe` |
| E-TIME-02 | Gap âm | cursor < 0 | Clamp 0 |
| E-TIME-03 | Shot/caption lệch > 0.002s | validate | Rebuild timing |
| E-TIME-04 | Caption chồng lấn | validate | Re-snap về `start >= prev.end + 0.001` |
| E-TIME-05 | Shot cuối thiếu `tail` | validate C5 | Padding im lặng cuối |
| E-TIME-06 | Cue dài hơn 2.5s không có motion | validate C12 | Motion scheduler chia lại |
| E-TIME-07 | Drift khi concat | so sánh tổng | Dùng `concat` demuxer, không filter phức tạp |
| E-TIME-08 | Silence trim quá tay | duration giảm > 40% | Giới hạn trim ≤ 150ms mỗi đầu |

### 8.5 Lỗi manifest/renderer

| Mã | Thông điệp thật | Xử lý |
|---|---|---|
| E-MAN-01 | `Expected version 1 and style B1, B2, B3 or B4` | Set `version:1`, `style:"B1"` |
| E-MAN-02 | `Even integer dimensions and integer fps required` | 1280×720, fps 30 |
| E-MAN-03 | `Voice supports path/lead/tail/contains_sfx...` | Bỏ mọi field lạ khỏi `voice` |
| E-MAN-04 | `Narration has no audio stream` | Re-export WAV PCM |
| E-MAN-05 | `Shot N: gap/overlap or nonpositive duration` | Rebuild timeline tuyến tính |
| E-MAN-06 | `Shots end at X; voice+lead+tail ends at Y` | Kéo shot cuối tới đúng Y |
| E-MAN-07 | `Text layer must be 1–400 characters` | Cắt/đổi sang caption |
| E-MAN-08 | `Unknown layer <type>` | Whitelist C8 |
| E-MAN-09 | `B1 pose atlas cannot be used in another style` | Chỉ B1 dùng `pose` |
| E-MAN-10 | `Only PNG/JPEG image layers` | Convert/nhân bản PNG |
| E-MAN-11 | `Key times must increase` | Sort + dedupe |
| E-MAN-12 | `Invalid size/opacity/progress keyframe` | Clamp 0–1, w>0 |
| E-MAN-13 | `Timed captions required` | Sinh caption từ cues |
| E-MAN-14 | `Missing file: X` | Kiểm tra asset trước khi build |
| E-MAN-15 | `Missing font: X` | Resolve tuyệt đối |
| E-MAN-16 | `Input assets cannot live in output/` | Copy asset ra `assets/` project |
| E-MAN-17 | `Renderer-owned output must not contain symlinks` | Từ chối, báo user |
| E-MAN-18 | `B1 principal picture inactive for over 2.5s` | Tăng tần suất motion |
| E-MAN-19 | `principal picture inactive: no isolated-layer pixel change` | Tăng biên độ ≥ 40 units |
| E-MAN-20 | `Motion diagnostics require unique layer ids` | Prefix `m-<shot>-` |
| E-MAN-21 | `Local motion requires ... role and story reason` | Sinh `role`+`reason` |
| E-MAN-22 | `... do not count as principal-picture micro-animation` | Không gắn motion vào text/shadow |
| E-MAN-23 | `... full-frame image ... does not count` | w < 45% |
| E-MAN-24 | `B1 caption preset invalidated` | Không đổi `captionFont/Size`; nếu buộc, thêm override |
| E-MAN-25 | `language_fallback requires actual missing glyphs` | Chỉ dùng khi font mặc định thiếu thật |
| E-MAN-26 | `Another renderer is running` | Kiểm tra lock, chờ/kill theo PID |
| E-MAN-27 | `Project directory already exists` | Dùng `init` khác hoặc thư mục mới |
| E-MAN-28 | `Create projects outside the installed Skill` | Đặt dưới `app/data/` |
| E-MAN-29 | `preview length ... at most 60 seconds` | Clamp 60 |
| E-MAN-30 | `Full production requires user-approved preview` (CLI) | App dùng `render()` trực tiếp + `approvals.json` |

### 8.6 Lỗi hạ tầng

| Mã | Tình huống | Xử lý |
|---|---|---|
| E-ENV-01 | Không có ffmpeg/ffprobe | Chặn, hiện `brew install ffmpeg` |
| E-ENV-02 | ffmpeg quá cũ (< 5) | Cảnh báo, kiểm tra codec `libx264` |
| E-ENV-03 | Node < 20 | Chặn |
| E-ENV-04 | `@napi-rs/canvas`/`sharp` lỗi ABI | Chạy `npm ci` lại; Node 26 đã test OK |
| E-ENV-05 | Python 3.15 không tương thích VieNeu | Tạo venv 3.12 bằng `uv` |
| E-ENV-06 | Model 2.16GB tải lỗi/gián đoạn | `HF_HUB_ENABLE_HF_TRANSFER`, resume |
| E-ENV-07 | Hết RAM khi render 1280×720×30fps | Streaming frame (đã có), không buffer |
| E-ENV-08 | Máy sleep giữa render | Chạy `caffeinate -i` quanh job |
| E-ENV-09 | Ổ đĩa đầy | Ước lượng trước: 1 phút audio 48k ≈ 5.8MB; 30 phút ≈ 173MB; cộng mp4 |
| E-ENV-10 | Port 7777 bận | Tự chọn 7778..7790 |
| E-ENV-11 | Trình duyệt đóng giữa job | Server tiếp tục; SSE reconnect |
| E-ENV-12 | Render crash giữa chừng (C21) | Chia chương; checkpoint báo stage |
| E-ENV-13 | Nhiệt độ CPU cao | Render 1 job, nghỉ giữa chương |
| E-ENV-14 | `-stream_loop -1` + filter graph treo với ffmpeg 6.0 static | Dùng ffmpeg hệ thống (9.0.2); ambience `loop:false`, dài bằng video |

### 8.7 Lỗi UI/UX

| Mã | Tình huống | Xử lý |
|---|---|---|
| E-UI-01 | Double click "Tạo" | Idempotency key theo `fingerprint` |
| E-UI-02 | Sửa text khi job đang chạy | Cho sửa, nhưng đánh dấu "cần tạo lại" |
| E-UI-03 | Preview > 60s | Không cho chọn |
| E-UI-04 | Ký tự tiếng Việt gõ IME | Dùng `input` event, không `keydown` |
| E-UI-05 | Script dán rất lớn | Debounce, không re-render toàn bộ |
| E-UI-06 | Seek video preview | Server phải hỗ trợ HTTP `Range` |
| E-UI-07 | XSS từ kịch bản | Chỉ `textContent`, không `innerHTML` |
| E-UI-08 | SSE mất kết nối | Fallback poll `/api/jobs/:id` mỗi 2s |
| E-UI-09 | Huỷ job | Kill child, xoá `render.lock` nếu PID chết |
| E-UI-10 | Xoá project đang render | Chặn |
| E-UI-11 | Tên project trùng | Thêm hậu tố `-2` |
| E-UI-12 | Đường dẫn có dấu cách/tiếng Việt | `spawn` dùng array args, không shell |

### 8.8 Lỗi quy trình/chất lượng

| Mã | Rủi ro | Xử lý |
|---|---|---|
| E-QA-01 | Tự nhận "đạt chuẩn B1" khi chưa review | Ghi rõ `visual_acceptance: pending_user_review` |
| E-QA-02 | Dùng reference video làm nội dung | Chỉ dùng để so sánh, không copy |
| E-QA-03 | Nhạc/SFX không có license | Chỉ dùng SFX procedural của runtime; không tự thêm nhạc |
| E-QA-04 | Clone giọng người khác | Checkbox xác nhận quyền + lưu vào checkpoint |
| E-QA-05 | Sửa file trong `skills/` | Chặn bằng review diff; chỉ ghi `app/` |
| E-QA-06 | Duyệt xong rồi sửa lời | Fingerprint đổi → huỷ approval, bắt duyệt lại |
| E-QA-07 | Nhiều giọng lạm dụng | Cảnh báo khi > 4 giọng; khuyến nghị narrator + tối đa 3 vai |
| E-QA-08 | Video 30 phút render 1 lần | Bắt buộc chế độ chương nếu > 5 phút |

---

## 9. Vòng validate & auto-fix

```js
// errors.mjs (rút gọn)
const RULES = [
  {re: /gap\/overlap|nonpositive duration/, fix: () => rebuildTimeline()},
  {re: /Shots end at .*; .* ends at/,      fix: () => extendLastShot()},
  {re: /Key times must increase/,          fix: () => sortKeys()},
  {re: /principal picture inactive for over 2\.5s/, fix: () => intensifyMotion()},
  {re: /no isolated-layer pixel change/,   fix: () => increaseAmplitude()},
  {re: /unique layer ids/,                 fix: () => uniqueIds()},
  {re: /Missing font/,                     fix: () => absoluteFont()},
  {re: /Text layer must be 1–400/,         fix: () => splitText()},
];
async function validateLoop(dir) {
  for (let i = 0; i < 3; i++) {
    const r = await runValidate(dir);
    if (r.ok) return r;
    const rule = RULES.find(x => x.re.test(r.stderr));
    if (!rule) return r;          // không tự sửa được → trả nguyên văn + gợi ý
    await rule.fix();
  }
  return runValidate(dir);
}
```

Nguyên tắc:
- Chỉ auto-fix lỗi **cơ học** (timing, sort, id, path).
- Không bao giờ tự sửa nội dung người dùng nhập.
- Mọi auto-fix ghi log để user thấy.

---

## 10. Test plan

### 10.1 Unit

| File | Test |
|---|---|
| `text.mjs` | NFC, emoji, markdown, dấu câu, tách cue, từ nối |
| `audio.mjs` | trim, resample, concat, probe duration |
| `planner.mjs` | 1 cue → 1 shot, chia shot > 2.5s, timing khớp |
| `motion.mjs` | mọi shot có motion, id duy nhất, biên độ ≥ 24 |
| `manifest.mjs` | pass `validate` với fixture 15s |
| `glyphs.mjs` | phát hiện đúng ký tự thiếu của Caveat |
| `errors.mjs` | map đúng 10 thông điệp mẫu |
| `srt.mjs` | timestamp đúng, không overlap, UTF-8 |

### 10.2 Fixture tiếng Việt

```
Narrator: Bạn có bao giờ tự hỏi vì sao mình cứ trì hoãn?
Mei: Mình có cả đống việc, nhưng lại ngồi xem video.
Narrator: Năm 2026, một nghiên cứu cho thấy 80% người mắc phải.
Mei: [thở dài] Vậy làm sao để thoát?
```

Phủ: dấu đủ loại, số, viết tắt, ngoặc, câu hỏi, emotion tag, tiếng Anh (`deadline`).

### 10.3 Integration

- Mock VieNeu server (trả WAV 1.2s cố định) → chạy full pipeline không cần model.
- So sánh `project.json` với golden file (bỏ timestamp).
- Chạy `node scripts/autopilot.mjs validate` thật.

### 10.4 E2E

1. Tạo project 15s → preview → assert `preview.mp4` tồn tại, duration ± 0.1s, có audio.
2. Sửa 1 cue → chỉ file audio của cue đó được tạo lại (đếm số lần gọi TTS).
3. Đổi giọng Mei → chỉ cue của Mei bị tạo lại.
4. Kill render giữa chừng → job state = failed, lock được dọn, chạy lại được.
5. Xoá `ffmpeg` khỏi PATH → preflight chặn với thông báo đúng.

### 10.5 Regression

- `cd skills/directing-stickman-videos && npm test` phải xanh (không sửa skill).
- `git status` không có thay đổi trong `skills/`.

---

## 11. Milestones

### Phase 0 — Bootstrap (0.5 ngày)

- [x] `app/package.json`, `app/.gitignore`, cập nhật `.gitignore` gốc (`app/data/`)
- [x] `scripts/setup-vieneu.sh`: clone VieNeu, `uv sync`, hướng dẫn chạy server
- [x] Tải + instantiate Playpen Sans, `OFL.txt`
- [x] `tools/font-coverage.py`
- **Done:** `node app/server/index.mjs` chạy, `/health` trả thông tin môi trường.

**Kết quả 2026-11-18:** server chạy tại `127.0.0.1:7777`; `/health` pass 8/8 check bắt buộc.
FFmpeg 6.0 + FFprobe 4.4 lấy từ npm static (không cần cài hệ thống).
Playpen Sans 1051 codepoints, 0 glyph tiếng Việt thiếu.

### Phase 1 — TTS + audio (1–2 ngày)

- [x] `tts.mjs` client (health, voices, speech, clone, retry)
- [x] Cache hash + atomic write
- [x] `audio.mjs`: trim, resample, concat, probe
- [x] `glyphs.mjs` preflight
- **Done:** CLI `node app/server/tts-smoke.mjs` tạo 3 giọng × 5 câu → `narration.wav` nghe được, timing khớp `ffprobe`.

**Kết quả 2026-11-18:** VieNeu v3 Turbo (ONNX CPU, 25 giọng) chạy tại `127.0.0.1:8000`.
15 câu × 3 giọng → `narration.wav` 44.097s, lệch 0.000s, tạo lần đầu 45s; lần sau dùng cache 1.4s.
Chế độ `--stub` xác nhận pipeline chạy được cả khi không có máy chủ TTS.

### Phase 2 — Text & planner (1 ngày)

- [x] Normalize + cue split + cảnh báo
- [x] Planner + timeline
- [x] Test fixture tiếng Việt
- **Done:** `script.json` → `plan.json` có timing chính xác, 0 overlap.

**Kết quả 2026-11-18:** kịch bản 101 từ / 3 nhân vật → 11 cue, `narration.wav` 29.631s,
11 shot (dài nhất 4.65s), `validation: {ok: true}`, 0 chồng lấn.
Cảnh báo hoạt động: chữ số, emoji, markdown, nhân vật chỉ 1 câu.
Bộ test: 22/22 pass.

### Phase 3 — Manifest + motion + validate (2–3 ngày)

- [x] `manifest.mjs` sinh `project.json`
- [x] `motion.mjs` scheduler
- [x] `errors.mjs` validate loop
- **Done:** `validate` pass cho video 15s; `validate` pass cho video 3 phút.

**Kết quả 2026-11-18:** `plan.json` (29.631s, 11 shot) → `project.json` pass `validate`
ngay lần đầu; pixel gate 111 cửa sổ, thay đổi nhỏ nhất **138 px** (ngưỡng 8).
Chạy lại toàn chuỗi trên project mới (`--stub`) cũng pass: 135 cửa sổ, min **501 px**.
32/32 unit test pass.

Phát hiện khi làm:
- Runtime nhận **đường dẫn `project.json`**, không nhận thư mục.
- Keyframe phải kết thúc đúng `shot.end - shot.start` (không round lên).
- B1 **bắt buộc** ambience bed có gain > 0 → thêm room tone loop rất nhỏ (không phải nhạc).
- Cần 1 layer có `motion.role/reason` mỗi shot; prop 240px trôi 26px cho ~138 px thay đổi.

### Phase 4 — Render CLI (1 ngày)

- [ ] `render-worker.mjs` + tiến độ
- [ ] Preview 30s + film.mp4
- **Done:** video 30s thật, xem được, không lỗi motion gate.

### Phase 5 — Web UI (2–3 ngày)

- [x] 4 màn: Script / Voices / Preview / Output
- [x] SSE progress, huỷ job, sửa cue, đổi giọng
- [~] Nghe thử giọng (đã có); upload clip clone (để sau)
- **Done:** user tự làm 1 video 60s từ đầu đến cuối.

**Kết quả 2026-11-18:** E2E qua API thật: tạo dự án → 8 cue → tạo 8 dòng giọng →
preview 22.267s → duyệt → film 22.267s; Range request trả 206. Đổi giọng làm approval
và preview bị huỷ đúng như thiết kế. Giọng mặc định UI và server khớp nhau.
47/47 test pass. Chưa kiểm tra bằng trình duyệt thật (máy không có Chrome):
UI được xác minh qua HTTP + review tĩnh.

Bổ sung: UI bật/tắt VieNeu (process con của studio). Đo thật: start → starting (owned, pid)
→ ready sau 8–12s; stop → `off` (không bị coi là crash); start lại → ready. Đóng studio
tự tắt server con; server chạy ngoài UI được đánh dấu `external` và không bị tắt hộ.

### Phase 6 — Chương & hoàn thiện (1–2 ngày)

- [ ] Chia chương tự động (mốc nghỉ dài nhất / theo tiêu đề)
- [ ] Render từng chương + concat
- [ ] Xuất `.srt`, `.vtt`
- [ ] Resume sau crash
- **Done:** video 5–10 phút; thử 30 phút (chạy nền).

### Phase 7 — QA & tài liệu (1 ngày)

- [ ] Test suite xanh
- [ ] `app/README.md` (cài, chạy, xử lý lỗi)
- [ ] Ghi rõ giới hạn so với sample

---

## 12. Rủi ro & đối sách

| Rủi ro | Mức | Khả năng | Đối sách |
|---|---|---|---|
| Motion gate 2.5s không qua | Cao | Cao | Scheduler bảo thủ (biên độ lớn), test sớm Phase 3 |
| Video trông "slideshow" | Cao | Chắc chắn | Chấp nhận; bù bằng prop + nhịp cắt + SFX |
| VieNeu CPU chậm | TB | Cao | Cache, chạy nền, hiển thị ETA |
| Font Playpen không khớp B1 | TB | TB | Thử 2–3 font, cho user chọn trong Settings |
| Render 30 phút mất 1.5h | TB | Cao | Chia chương, `caffeinate`, chạy qua đêm |
| Crash mất toàn bộ render | Cao | TB | Chia chương; checkpoint |
| Voice clone không nhất quán | TB | TB | Giới hạn 2–4 giọng; nghe duyệt sớm |
| Người dùng sửa lời → lệch timing | TB | Cao | Tự động re-time; fingerprint huỷ approval |
| Sai lệch kỳ vọng "như sample" | Cao | Cao | Ghi rõ trong UI + README |

---

## 13. Vận hành

### Dung lượng (ước tính)

| Thành phần | 1 phút | 30 phút |
|---|---|---|
| WAV 48k mono 16-bit | 5.8 MB | 173 MB |
| Cache TTS (lines) | ~5.8 MB | ~173 MB |
| MP4 720p CRF20 | ~8–15 MB | 250–450 MB |
| Model VieNeu | 2.16 GB (một lần) | — |
| **Tổng/project** | ~20 MB | ~0.8 GB |

### Lệnh chạy

```bash
# 1. Dịch vụ TTS (terminal riêng)
cd ~/tools/VieNeu-TTS
uv run python -m apps.openai_speech        # http://127.0.0.1:8000

# 2. App
cd app && node server/index.mjs            # http://127.0.0.1:7777

# 3. Render dài, chống sleep
caffeinate -i node server/index.mjs
```

### Dọn dẹp

- `GET /api/projects/:id/usage` → dung lượng
- Nút "Xoá cache audio" (giữ `script.json` + `film.mp4`)
- Không tự xoá gì khi chưa xác nhận

---

## 14. Bảo mật & license

- Chỉ bind `127.0.0.1`, không mở LAN.
- Không có auth (local), nhưng chặn `Host` lạ và CORS mặc định.
- Không lưu API key (VieNeu local, Gemini không dùng ở MVP).
- Upload giới hạn 20MB, chỉ `.wav/.mp3/.flac/.ogg/.m4a`.
- Path traversal: mọi path resolve + kiểm tra nằm trong `app/data/<id>`.
- Font: OFL 1.1 → giữ `OFL.txt`, không đổi tên family.
- VieNeu: Apache 2.0 → ghi credit trong README.
- Repo: MIT, giữ nguyên header license.

---

## 15. Câu hỏi mở

1. ~~Preview 20s hay 30s?~~ → **30s** (đã chốt)
2. ~~Có cần nhạc nền?~~ → **Không** (đã chốt; ghi omission vào checkpoint)
3. ~~Upload ảnh riêng?~~ → **Không** ở MVP (đã chốt)
4. ~~B2 ngay hay B1 trước?~~ → **B1 trước** (đã chốt)
5. ~~Ngôn ngữ UI?~~ → **Tiếng Việt hoàn toàn** (đã chốt)

---

## 16. Definition of Done

- [ ] Tạo được video 60 giây tiếng Việt, 2 giọng, từ script đến MP4, không dùng API trả phí.
- [ ] `validate` pass mà không cần sửa tay.
- [ ] Preview hiện trong web; sửa 1 cue chỉ regenerate cue đó.
- [ ] Mọi lỗi trong §8 có thông báo tiếng Việt + hành động cụ thể.
- [ ] `skills/` không thay đổi (`git diff --stat skills/` rỗng).
- [ ] `npm test` của skill vẫn xanh.
- [ ] README ghi rõ giới hạn chất lượng so với sample.
