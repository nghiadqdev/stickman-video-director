# Stickman Studio

Web app local biến kịch bản tiếng Việt thành video B1, dùng lại runtime của
`skills/directing-stickman-videos` (không sửa skill).

**Trạng thái hiện tại: Phase 0–6.**
Hai đường render:

1. **AI Director + Stickman Kino** (khuyến nghị, mặc định khi có key): DeepSeek đọc kịch bản,
   viết `scenes.js` có bối cảnh/hành động/camera; Kino render 1080p với 58 pose / 202 prop /
   19 chart. Cần `AI_API_KEY`.
2. **Template** (miễn phí): renderer nội bộ, nhanh, hình đơn giản; dùng khi chưa cấu hình AI.

Cả hai đường đều dùng được trên web: tab **AI Director · Kino 1080p** và tab **Template**.
UI tự mở tab AI khi đã có key và Kino.

---

## Yêu cầu

| Thành phần | Ghi chú |
|---|---|
| Node ≥ 20 | Máy đang chạy Node 26 |
| FFmpeg + FFprobe | Khuyến nghị `brew install ffmpeg` (đã cài 9.0.2). Bản static trong `node_modules` chỉ là fallback |
| VieNeu-TTS | Tuỳ chọn cho Phase 1; bắt buộc khi tạo giọng thật |

Thứ tự tìm ffmpeg: `FFMPEG`/`FFPROBE` → `app/bin` → `PATH` (bản hệ thống) → npm static.

> **Đừng dùng ffmpeg-static 6.0 để render.** Bản này treo vô hạn khi gặp
> `-stream_loop -1` kết hợp filter graph audio của runtime. Vì vậy ambience
> được sinh dài bằng cả video và đặt `loop: false`, và app ưu tiên bản hệ thống.

## Cài đặt

```bash
cd app
npm install          # cài ffmpeg-static, ffprobe-static
npm run doctor       # kiểm tra môi trường
```

Cài máy chủ giọng đọc (một lần):

```bash
bash scripts/setup-vieneu.sh      # từ thư mục gốc repo
```

Script clone VieNeu-TTS vào `~/tools/VieNeu-TTS` và chạy `uv sync`
(không cần GPU, không cần torch). Model ~2.2 GB tải ở lần tạo giọng đầu tiên.

## Chạy

```bash
cd app
npm start          # http://127.0.0.1:7777
```

Mở trang, ở thẻ **Máy chủ giọng đọc** bấm **Bật máy chủ**. Lần đầu mất ~10–30 giây
để nạp model; trạng thái đổi `đang khởi động… → sẵn sàng`. Nút **Tắt** dừng server
bất cứ lúc nào, và đóng studio cũng tự tắt server do nó bật.

Muốn chạy TTS ngoài UI (ví dụ trong terminal riêng):

```bash
cd ~/tools/VieNeu-TTS
uv run python -m apps.openai_speech
```

Khi đó UI hiện `chạy ngoài UI` và **không** tắt hộ process đó.
Đặt `STUDIO_KEEP_TTS=1` nếu muốn studio không tắt server lúc thoát.

Mở **http://127.0.0.1:7777** rồi làm theo 3 bước trên trang:

1. **Kịch bản** — nhập tiêu đề + nội dung, bấm *Phân tích & lưu*.
   Mỗi dòng `Tên: nội dung` là một lượt nói; dòng không có tên thuộc người nói trước đó.
2. **Giọng đọc** — mỗi nhân vật có một ô chọn giọng và nút *Nghe thử*.
   Đổi giọng sẽ yêu cầu tạo lại preview.
3. **Preview & duyệt** — bấm *Tạo preview 30 giây*, xem video ngay trên trang,
   tick *Tôi đã xem và đồng ý*, rồi *Render toàn bộ*.

Tiến độ hiển thị theo từng bước (tạo giọng 3/8 → render shot 5/11…), có nút Huỷ.
Trang tự lưu dự án và mở lại dự án gần nhất.

## Kiểm tra Phase 1

```bash
cd app

npm run smoke -- --stub        # không cần VieNeu: kiểm tra toàn bộ pipeline âm thanh
npm run smoke                  # 3 giọng × 5 câu bằng VieNeu thật
npm run smoke -- --voices "Mai Anh,Adam" --lines 3
npm run smoke -- --clone-clip ~/giong-mau.wav --clone-name giong_cua_toi
```

Kết quả:

```
app/data/smoke/narration.wav   # track liên tục 48 kHz mono
app/data/smoke/captions.json   # timing từng câu (đo thật bằng ffprobe)
app/data/smoke/report.json     # báo cáo đầy đủ
```

Tiêu chí đạt: `Lệch ≤ 0.060s` giữa thời lượng kế hoạch và ffprobe.

## Lệnh

| Lệnh | Việc |
|---|---|
| `npm start` | Chạy web + API tại `127.0.0.1:7777` (tự đổi cổng nếu bận) |
| `npm run doctor` | Kiểm tra Node, FFmpeg, font, asset, dung lượng, VieNeu |
| `npm run smoke` | Tạo 15 câu thoại, ghép `narration.wav` |
| `npm run plan` | Kịch bản → cue → narration → `plan.json` (Phase 2) |
| `npm run manifest` | `plan.json` → `project.json` + validate + pixel gate (Phase 3) |
| `npm run render` | Render preview 30s hoặc `--full` ra MP4 (Phase 4) |
| `npm run director` | Kịch bản → DeepSeek viết cảnh → Kino render 1080p (Phase 6) |
| `npm test` | Unit test cho cache, timing, glyph, tách cue, shots |

## Phase 2 — kịch bản thành kế hoạch cảnh

```bash
cd app
npm run plan -- --stub                    # không cần VieNeu
npm run plan                              # giọng thật, kịch bản mẫu
npm run plan -- --script ./kich-ban.txt   # kịch bản của bạn
npm run plan -- --voices "Mai Anh,Adam" --title "Tên video"
```

Kết quả trong `app/data/plan-smoke/` (hoặc `--project <tên>`):

```
script.json   # kịch bản đã chuẩn hoá, phân vai, giọng từng câu
plan.json     # cue có timing thật + shots + prop + validation
narration.wav # audio cuối
```

Kịch bản hỗ trợ:

```text
Người dẫn chuyện: Câu mở đầu.
Mai: Mình có một ý tưởng. [thở dài]
Nam: Vậy thì bắt đầu thôi.
```

Quy tắc tách cue:

| Quy tắc | Giá trị |
|---|---|
| Tối đa mỗi cue | 12 từ / 240 ký tự |
| Tối thiểu | 3 từ (gộp với cue trước nếu cùng đoạn) |
| Ưu tiên cắt | `.!?` → `, ; :` → giới hạn từ |
| Không cắt | ngay trước/sau từ nối (`và`, `rằng`, `nhưng`…) |
| Xuống dòng | được coi là một nhịp — **không** gộp qua dòng |
| Mỗi shot | tối đa 5 giây, không hở/chồng |

Cảnh báo (không chặn):

| Mã | Nghĩa |
|---|---|
| `W-INPUT-01` | Có chữ số — nghe lại cách đọc |
| `W-INPUT-02` | Có viết tắt |
| `W-INPUT-03` | Nhiều từ tiếng Anh |
| `W-INPUT-04` | Đã bỏ emoji |
| `W-INPUT-05` | Không thấy phân vai → 1 giọng kể |
| `W-INPUT-06` | Đã bỏ thẻ cảm xúc không hỗ trợ |
| `W-INPUT-07` | Đã bỏ markdown |
| `W-INPUT-08` | Nhân vật chỉ có 1 câu |
| `W-INPUT-09` | Nhân vật chưa có giọng riêng |

## Phase 3 — manifest và kiểm tra runtime

```bash
cd app
npm run manifest -- --project plan-real
npm run manifest -- --project chain --json
npm run manifest -- --project plan-real --no-motion   # bỏ pixel gate (nhanh)
```

Kết quả:

```
project.json    # manifest B1 đã qua validate + pixel gate
ambience.wav    # room tone rất nhỏ (bắt buộc bởi runtime)
```

Manifest gồm:

| Thành phần | Nội dung |
|---|---|
| `voice` | `narration.wav`, lead/tail = 0 (đã nằm trong file) |
| `captions` | 1 dòng/cue, timing thật từ ffprobe |
| `shots` | liền mạch, tối đa 5s, mỗi shot 1 pose + 1 prop |
| `sfx` | pop khi prop đổi, gain 0.02 |
| `ambience` | room tone dài bằng video (`loop: false`), gain 0.1, fade 0.5s |
| `font` | Playpen Sans tuyệt đối |

Bố cục 3 kiểu luân phiên (nhân vật trái/phải/giữa, prop đối diện) để đỡ đơn điệu.
Mỗi shot có **một layer chuyển động khai báo** (`motion.role`, `motion.reason`,
keyframe vào khung + trôi), đủ cho gate 2,5 giây.

Kiểm tra sau khi build:

```
[1/1] motion_density=0 → ✓ hợp lệ
Pixel gate: ✓ 111 cửa sổ · thay đổi nhỏ nhất 138 px (ngưỡng 8)
```

`Pixel gate` là phần `validate` **không** kiểm tra: nó vẽ frame thật bằng painter
của runtime rồi đếm pixel thay đổi trên từng cửa sổ 2,25 giây.

Mã lỗi thường gặp:

| Mã | Nghĩa | Xử lý |
|---|---|---|
| `E-MAN-18` | Hình đứng yên > 2,5s | Tự tăng `motion_density` và build lại |
| `E-MAN-05/06` | Shot hở/chồng/lệch | Build lại từ plan |
| `E-MAN-23` | Chuyển động toàn khung | Giảm kích thước prop |
| `E-MAN-24` | Caption sai preset B1 | Không đặt `captionFont`/`captionSize` |
| `E-MAN-99` | Lỗi chưa ánh xạ | Xem chi tiết cuối log |

## Phase 4 — render video

```bash
cd app
npm run render -- --project plan-real                 # preview (mặc định 30s)
npm run render -- --project plan-real --seconds 15
npm run render -- --project plan-real --full          # toàn bộ phim
npm run render -- --project plan-real --replace       # bỏ qua cache
```

Kết quả trong `app/data/<project>/output/`:

```
preview.mp4 / film.mp4       H.264 1280x720 yuv420p + AAC 48kHz
preview.srt / film.srt       phụ đề (UTF-8)
preview.vtt / film.vtt
*-contact-sheet.png          9 khung hình đại diện
*-reference/                 evidence + template review của runtime
studio-render.json           thống kê + danh sách lỗi (nếu có)
```

Sau khi render, CLI tự kiểm tra bằng ffprobe:

| Kiểm tra | Ngưỡng |
|---|---|
| Thời lượng | lệch ≤ 0.15s so với plan |
| Video | phải có, `yuv420p` |
| Audio | phải có |
| Dung lượng | > 50 KB |
| Decode toàn bộ | `pass` |

**Số đo thực tế** (kịch bản 11 cue, 3 giọng, 29.631s):

```
889 frame · 11 shot · 16.9s render lần đầu
1.6 MB · h264 1280x720 · aac 48kHz mono
111 cửa sổ chuyển động · min 138 px
Preview → full: 11/11 shot dùng cache, còn 12.6s
Render lại khi không đổi gì: 0.1s
```

Render dùng cache theo fingerprint: sửa 1 câu → chỉ shot liên quan được dựng lại.

## Phase 6 — AI Director + Stickman Kino

### Dùng trên web

1. Mở http://127.0.0.1:7777
2. Nhập kịch bản, bấm **Phân tích & lưu**
3. Ở thẻ **2 · Tạo preview**, chọn tab **AI Director · Kino 1080p**
4. Bấm **Chọn nhân vật** (AI chọn preset/màu/tóc; không có key thì dùng mặc định)
5. Bấm **Tạo bằng AI (1080p)** — tiến độ hiện từng bước, xong video xuất hiện ở thẻ 3
6. Phụ đề tải kèm `.srt` và tự bật trong trình phát (track tiếng Việt)

Server trả `GET /api/ai` để UI biết đã có key/Kino chưa.

### Cài một lần

```bash
# 1. Engine hình (MIT, không cần GPU)
git clone https://github.com/dsauce/stickman-kino ~/tools/stickman-kino
cd ~/tools/stickman-kino && npm install && node bin/stickman.mjs setup

# 2. Cấu hình AI (DeepSeek)
cd /duong/dan/repo
cp .env.example .env
# mở .env, điền AI_API_KEY=sk-...
```

`.env` nằm ở gốc repo và đã bị gitignore. Không commit key.

### Chạy

```bash
cd app

# xem trước mọi thứ KHÔNG gọi AI (film.json, VO, prompt)
npm run director -- --script /tmp/kich-ban.txt --dry-run

# chạy thật: DeepSeek viết scenes.js, Kino render
npm run director -- --script /tmp/kich-ban.txt --title "Hiệu ứng ánh sáng"

# chọn theme/nhạc/giọng
npm run director -- --script /tmp/kich-ban.txt --theme studio --music playful \
  --voices "Hùng=Thiện Minh,Linh=Mai Anh"

# chỉ sinh scenes.js, chưa render
npm run director -- --script /tmp/kich-ban.txt --no-build
```

Kết quả:

```
~/tools/stickman-kino/videos/<id>/     film.json, scenes.js, brief.json, assets/vo/*.wav
app/data/kino/<id>/film.mp4            bản copy để mở
```

### Hai lớp hoạt động thế nào

**Lớp 1 — AI đạo diễn (DeepSeek).**
Code lo phần tất định: tách câu, gán giọng, tạo `film.json`, gọi VieNeu, kiểm tra.
AI chỉ viết **`scenes.js`** — tức là code gọi engine, không sinh ảnh.
Sau khi AI viết: `node --check` → `kino check` → nếu lỗi, gửi log lại cho AI sửa
(tối đa `AI_MAX_REPAIRS`, mặc định 2) → render.

Prompt đạo diễn hiện ép mỗi cảnh có **3 nhịp** (thiết lập → hành động → kết quả),
dùng `sc.env.*` cho bối cảnh, 2–4 prop có tương tác thật, đa dạng cỡ cảnh
(toàn/trung/cận), camera có lý do và không đặt tiêu đề ở mọi cảnh. Nhân vật bị giới hạn
`size ≤ 860` để không cắt đầu; tiêu đề phải có `bg`/`outline`/`shadow` khi nằm trên
cảnh nhiều chi tiết; nền `night`/`space` phải dùng chữ `paper`/trắng. Trước khi gọi
`kino check`, code còn qua **quality floor** trong `staticProblems`; thiếu bối cảnh,
thiếu hành động, thiếu camera, prop lơ lửng, lặp cỡ cảnh, nhân vật quá lớn hoặc chữ
không đủ tương phản sẽ bị trả lại cho AI sửa.

Rig Kino local cũng được chỉnh nhẹ trong `engine/sm-rig.js`: nét mặc định `0.022H`
(mảnh hơn), chân ngắn hơn và torso rộng hơn một chút. Nếu bạn cập nhật Kino từ upstream,
cần áp lại thay đổi này.

`theme` và `music` có thể để **`auto`**: app chọn theo chủ đề (công nghệ → `dark`,
bài giảng → `chalkboard`, tài chính → `light`, động lực → `sunset`…). Chọn tay vẫn
được ưu tiên. Cảnh đầu mở bằng `sc.title` làm hook, cảnh cuối chốt bằng hành động +
câu ngắn; app cố ý **không** gắn intro/outro preset vào clip có thoại vì preset
chồng lên lời và làm lệch mốc cảnh. Chart/sơ đồ được dặn `hide(0) → show(0.5)` để
không bị lớp chuyển cảnh che lúc kiểm tra.

**Lớp 2 — Casting nhân vật.**
Mỗi speaker có một "character bible" cố định: preset + màu áo + tóc + kính.
AI được yêu cầu dùng đúng bible đó ở mọi cảnh, nên nhân vật không đổi hình.
Có thể để AI chọn (khi có key) hoặc dùng casting mặc định (không cần key).

### Chi phí

Chỉ tốn token LLM, không tốn tiền sinh ảnh. Một video 45–60s ≈ 2 lần gọi
(casting + scenes) ≈ vài nghìn token. Video 30–45 phút chủ yếu tốn thời gian render
của Kino (~1–2 phút cho mỗi phút video 1080p trên máy này).

### Giới hạn

- AI có thể viết cảnh sai logic; vòng `check` chỉ bắt lỗi kỹ thuật, không bắt ngữ nghĩa.
- Kino không hỗ trợ tương tác tay-chân giữa hai nhân vật.
- Caption Kino đã tắt; phụ đề do app tạo theo cue ngữ nghĩa (SRT track), không burn vào video.
- AI vẫn có thể chọn hành động chưa đúng ngữ nghĩa; `kino check` + quality floor chỉ bắt
  lỗi kỹ thuật/bố cục, không thay người duyệt nội dung.
- Chưa có bước tự xem contact sheet để sửa bố cục (dự kiến ở bản nâng cấp đầy đủ).

## Giao diện (Phase 5)

| Endpoint | Việc |
|---|---|
| `GET /api/projects` | Danh sách dự án |
| `POST /api/projects` | Tạo dự án |
| `GET /api/projects/:id` | Trạng thái + phân tích kịch bản |
| `PUT /api/projects/:id` | Sửa tiêu đề / kịch bản / giọng |
| `POST /api/projects/:id/preview` | Chạy job preview (202 + job id) |
| `POST /api/projects/:id/approve` | Ghi nhận duyệt theo fingerprint |
| `POST /api/projects/:id/render` | Render toàn bộ |
| `GET /api/jobs/:id/events` | SSE tiến độ |
| `DELETE /api/jobs/:id` | Huỷ job |
| `POST /api/audition` | Nghe thử giọng (trả WAV) |
| `GET /api/projects/:id/media/...` | File kèm (hỗ trợ HTTP Range) |
| `GET /api/tts` | Trạng thái máy chủ giọng đọc (owned, pid, log, health) |
| `POST /api/tts/start` | Bật VieNeu như process con của studio |
| `POST /api/tts/stop` | Tắt server do studio bật |

Quy tắc an toàn:

- Chỉ một job/dự án; job render chạy trong process con nên có thể huỷ.
- Duyệt gắn với **fingerprint** của manifest: sửa kịch bản hoặc giọng là approval
  tự huỷ, preview cũ bị ẩn.
- Mọi thao tác ghi đều đi qua kiểm tra id/path; media chỉ phục vụ trong thư mục dự án.

## API

| Endpoint | Trả về |
|---|---|
| `GET /health` | Trạng thái môi trường đầy đủ |
| `GET /api/voices` | Danh sách giọng từ VieNeu |
| `GET /api/fonts` | Font và độ phủ glyph tiếng Việt |
| `GET /api/config` | Cấu hình đang chạy |

Chỉ bind `127.0.0.1`; request có `Host` lạ bị trả 403.

## Cấu trúc

```
app/
├── fonts/                 Playpen Sans (Regular/Bold) + OFL + coverage.json
├── server/
│   ├── index.mjs          HTTP + static UI
│   ├── doctor.mjs         kiểm tra môi trường
│   ├── binaries.mjs       tìm ffmpeg/ffprobe
│   ├── audio.mjs          trim, resample, ghép, probe
│   ├── tts.mjs            client VieNeu + retry + clone
│   ├── cache.mjs          cache theo hash(nội dung + giọng)
│   ├── narration.mjs      timeline + narration.wav
│   ├── glyphs.mjs         kiểm tra glyph tiếng Việt
│   ├── text.mjs           chuẩn hoá, phân vai, tách cue
│   ├── planner.mjs        cue → shots, prop, validation
│   ├── manifest.mjs       sinh project.json (B1)
│   ├── validate.mjs       gọi runtime validate + ánh xạ lỗi
│   ├── motion-check.mjs   pixel gate 2,5s (không cần encode)
│   ├── render-worker.mjs  tiến trình con gọi render()
│   ├── render-cli.mjs     CLI render + kiểm tra output
│   ├── render-check.mjs   kiểm tra MP4 (duration/stream/pix_fmt)
│   ├── projects.mjs       trạng thái dự án, fingerprint, approval
│   ├── jobs.mjs           hàng đợi job + sự kiện
│   ├── pipeline.mjs       TTS → narration → plan → manifest → render
│   ├── tts-service.mjs    bật/tắt VieNeu, log, phát hiện server ngoài
│   ├── ai.mjs             client OpenAI-compatible (DeepSeek)
│   ├── casting.mjs        character bible (preset/màu/tóc/kính)
│   ├── kino.mjs           gọi CLI Stickman Kino
│   ├── director.mjs       pipeline AI director
│   ├── ai-director.mjs    CLI `npm run director`
│   ├── tts-smoke.mjs      nghiệm thu Phase 1
│   ├── plan-smoke.mjs     nghiệm thu Phase 2
│   └── manifest-smoke.mjs nghiệm thu Phase 3
├── web/                   UI tiếng Việt (Phase 0)
├── data/                  dữ liệu dự án (gitignored)
└── tests/
```

## Font

B1 mặc định dùng Caveat cho chữ trong cảnh, nhưng **Caveat thiếu 80 glyph
tiếng Việt** (ơ, ư, ạ, ế…). Vì vậy:

- Chữ trong cảnh: **Playpen Sans** (đủ dấu, OFL 1.1).
- Caption B1 landscape: **Noto Sans** của runtime (đủ dấu).
- `app/fonts/coverage.json` sinh bởi `tools/font-coverage.py`; chạy lại khi đổi font:

```bash
python3 tools/font-coverage.py app/fonts/*.ttf \
  skills/directing-stickman-videos/assets/fonts/*.ttf
```

## Mã lỗi thường gặp

| Mã | Nghĩa | Cách sửa |
|---|---|---|
| `E-ENV-01` | Không thấy ffmpeg | `npm install` trong `app/` hoặc `brew install ffmpeg` |
| `E-TTS-01` | Chưa chạy VieNeu | `cd ~/tools/VieNeu-TTS && uv run python -m apps.openai_speech` |
| `E-TTS-03` | Giọng không tồn tại | `curl -s localhost:8000/v1/voices` xem tên đúng |
| `E-TTS-07` | Máy chủ bận (429) | Chạy lại; CPU chỉ phục vụ 1–2 stream |
| `E-TTS-11` | Âm thanh rỗng | Kiểm tra text, thử câu ngắn hơn |
| `E-FONT-02` | Thiếu coverage.json | Chạy `tools/font-coverage.py` |
| `E-FONT-03` | Font thiếu ký tự | Đổi font hoặc sửa chữ |
| `E-AUDIO-03` | File không có audio | Xoá cache: `rm -rf data/<project>/audio` |
| Video không nghe thấy tiếng | Kiểm tra loa/tab mute trước | `ffprobe -v error -select_streams a -show_entries stream=codec_name,channels -of default=nw=1 data/<project>/kino/film.mp4` và `ffmpeg -i data/<project>/kino/film.mp4 -af volumedetect -f null -`; nếu có `mean_volume` là file có tiếng |

## Giới hạn đã biết

- Video dài > 5 phút chưa chia chương/resume; AI Director cũng render một mạch.
- UI chỉ tắt được server do chính nó bật; server khởi động bên ngoài thì không.
- Chưa có undo/lịch sử phiên bản cho kịch bản.
- Output chưa qua **independent review**: `visual_acceptance = pending_independent_review`.
  Duyệt của bạn là duyệt của người dùng, không phải chứng nhận đạt chuẩn sample B1.
- Kino dùng character preset/pose atlas có sẵn (chưa có art riêng cho từng nhân vật).
  Template B1 còn đơn giản hơn; tab AI là đường nên dùng khi cần hình sinh động.
- Phụ đề do app tạo thành track SRT, không burn vào video; chữ trong cảnh do AI đặt
  bằng `sc.title`/`sc.text`/`sc.label`.
- Ambience là room tone rất nhỏ (bắt buộc bởi runtime), không phải nhạc nền.
- VieNeu giữ giọng clone **trong RAM**: khởi động lại server phải đăng ký lại
  (app sẽ tự làm ở Phase 2).
- CPU chỉ phục vụ 1–2 request cùng lúc; app gọi tuần tự.
- Chưa hỗ trợ nhạc nền (chủ ý) và chưa upload ảnh.
