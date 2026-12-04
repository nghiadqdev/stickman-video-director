# Cinematic Stickman — Refactor & Implementation Plan

> **Status:** implementation plan; no production code changes are implied by this document.
> **Created:** 2026-12-04
> **Target repository:** nghi adqdev/stickman-video-director
> **Working branch:** docs/cinematic-stickman-refactor-plan
> **Primary target:** high-quality cinematic stickman explainers, starting with Stickman Kino.
> **Secondary renderer experiment:** B2 Colorful Hand-Drawn using the existing Autopilot manifest runtime.
> **Deferred option:** B5 Character Explainer; only evaluate after the shared Storyboard pipeline is proven.

---

## 1. Executive decision

Build a **renderer-neutral Storyboard and Review layer first**. Keep the existing app, VieNeu TTS, project storage, jobs/SSE, media serving and both current render paths working while the new path is introduced.

The intended order is:

1. Establish a repeatable visual and cost benchmark.
2. Define a renderer-neutral Storyboard contract and project artifact layout.
3. Generate Storyboard JSON from the script and actual narration timing.
4. Add a Web UI to inspect, edit, approve or reject shots before rendering.
5. Compile approved Storyboard data into Stickman Kino scenes.
6. Add animation direction, shot-level QA and bounded repair.
7. Run a controlled B2 experiment through the existing Autopilot runtime.
8. Decide from benchmark evidence whether Kino remains the primary renderer or B2 deserves production investment.

**Do not choose a renderer-specific data model as the source of truth.** Storyboard represents story intent; adapters translate it into the capabilities of a particular renderer.

### Decisions

| Area | Decision |
|---|---|
| First production style | Cinematic Stickman on Kino |
| Shared foundation | Renderer-neutral Storyboard + Review |
| Existing Template path | Keep operational as legacy/quick-draft path |
| Existing AI Director path | Migrate gradually; do not replace it in one rewrite |
| B2 | Benchmark after Storyboard and Kino path work; reuse Autopilot manifest runtime |
| B5 | Deferred; dedicated renderer/presenter/asset requirements make it a separate investment |
| Voice | Keep VieNeu local TTS and existing line cache |
| AI orchestration | DeepSeek-compatible API, configurable by task; default to cost-efficient model and record actual usage |
| UI | Extend current vanilla HTML/CSS/JS Studio; no frontend framework migration in this project |
| Review | Human review in Web UI; approval bound to an artifact fingerprint |
| Assets | Local project assets with source, hash, dimensions, licensing/provenance and style metadata |
| Skill runtime | Treat skills/directing-stickman-videos as an external runtime dependency; do not modify its internals in the first implementation phases |
| Delivery | Existing preview approval gate remains; add a separate Storyboard approval gate |

---

## 2. Current repository baseline

This section describes the repository structure inspected when this plan was written. Re-check the current source before each implementation PR because paths and behavior can change.

### 2.1 There are two render paths today

**Template path**

    script
      -> parseScript()
      -> VieNeu voice resolution and cached TTS
      -> narration
      -> planner.mjs
      -> manifest.mjs
      -> project.json (currently style B1)
      -> render-worker.mjs
      -> skills/directing-stickman-videos/scripts/autopilot-core.mjs
      -> skills/directing-stickman-videos/scripts/autopilot-render.mjs

Relevant files:
- app/server/pipeline.mjs
- app/server/planner.mjs
- app/server/manifest.mjs
- app/server/narration.mjs
- app/server/audio.mjs
- app/server/render-worker.mjs
- app/server/projects.mjs

The current manifest builder is specifically B1-shaped: it chooses a pose atlas entry and a prop image, then emits a small set of layers per shot. The worker imports the shared Autopilot runtime from the Skill directory.

**AI Director / Kino path**

    script
      -> parseScript()
      -> splitClips()
      -> cast selection
      -> VieNeu VO generation/cache
      -> DeepSeek generates scenes.js
      -> syntax/static/Kino validation + repair
      -> Stickman Kino build
      -> MP4 + SRT/VTT

Relevant files:
- app/server/director.mjs
- app/server/ai-director.mjs
- app/server/kino.mjs
- app/server/kino-catalog.mjs
- app/server/casting.mjs
- app/server/subtitles.mjs
- app/server/ai.mjs
- app/server/pipeline.mjs

Today, splitClips() groups dialogue using speaker/cue/word limits, and the Director prompt asks for one Kino scene per clip. This couples narration chunking to visual scene boundaries. The new Storyboard must break that coupling: one spoken cue may support multiple shots, and a shot may communicate a visual idea across multiple cues when the meaning and timing justify it.

### 2.2 Studio infrastructure to preserve

- app/server/index.mjs: local HTTP server, API routes and media serving.
- app/server/jobs.mjs: one active job per project, cancellation, event history.
- app/server/projects.mjs: studio.json persistence, project listing and preview approval.
- app/web/index.html, app/web/app.js, app/web/style.css: current vanilla Studio UI.
- app/server/cache.mjs and app/server/tts.mjs: cached TTS path and voice integration.
- app/tests/*.test.mjs: existing regression suite.

The current project metadata uses schema 1. Approval is fingerprint-bound, but the reviewer object currently includes independent: true even though the human approval is performed by the user in the same app. The refactor must represent authorship, automated QA and human approval as separate concepts; do not claim an independent reviewer unless one actually exists.

### 2.3 Runtime boundaries

- Kino is accessed through app/server/kino.mjs and its CLI. Use only operations/capabilities verified by the local Kino catalog and checks.
- The Autopilot runtime supports B1/B2/B3 under its manifest runtime. B2 reuses that runtime but has a different art contract and requires authored image layers; it is not a simple B1 recolor.
- B5 has a dedicated Character Explainer renderer and additional presenter, artwork, motion and review contracts. Do not treat B5 as another manifest style.
- Do not edit Skill runtime internals during the initial Storyboard/Kino milestones. If an adapter requires a runtime capability change, record the exact limitation and propose a separate scoped change.

---

## 3. Product goal and non-goals

### Goal

Produce explainer videos where the visual storytelling is deliberately directed rather than mechanically illustrating each sentence. A 15-minute video must be planned as a sequence of story beats, scenes and shots with pacing, visual variation, character continuity, readable captions and motivated audio.

### Success means

- The Storyboard explains what the viewer should understand or feel in each shot.
- Shots have a distinct visual purpose, composition and focal subject.
- Character, prop, environment and visual style remain consistent when continuity requires it.
- Physical interactions are represented explicitly; hands do not appear to hold or touch objects by accident.
- Captions follow spoken meaning and timing, not arbitrary word-count slicing.
- The user can inspect and edit the Storyboard before rendering.
- QA can identify a specific failed shot and give an actionable repair request.
- Renderers can be compared on the same approved Storyboard and benchmark script.
- Token use, render time, retries and human review findings are measurable.

### Non-goals for the first release

- Replacing the whole Studio or introducing React/Vue/Svelte.
- Rewriting the Kino engine.
- Building a general-purpose physics engine or universal inverse-kinematics contact solver.
- Automatically generating every background, character and prop with a paid image model.
- Automatically approving a video based only on static checks or AI self-review.
- Integrating B5 before the shared Storyboard format is stable.
- Promising an 8/10 or 9/10 quality score before benchmark videos have been reviewed.
- Breaking the existing Template path while the Cinematic path is being developed.

---

## 4. Target architecture

    Script + project settings
             |
             v
    Script Intelligence
      - topic and factual claims
      - narrative beats
      - cast and character motivations
      - emotional arc and pacing
             |
             v
    Style Bible
      - visual language and palette
      - character identity and proportions
      - environment / prop rules
      - caption profile
      - camera grammar
             |
             v
    Renderer-neutral Storyboard
      - scenes and shots
      - narration anchors and timing
      - composition and focal subject
      - action and contact constraints
      - continuity references
      - caption and sound intent
             |
             v
    Web Storyboard Review
      - inspect, edit, approve/reject
      - shot-level regeneration with context
             |
             v
    Animation Director + Audio Director
      - motion phases and transitions
      - narration-aligned event timing
      - ambience, SFX and music intent
             |
             v
    Renderer Adapter / Compiler
       |             |               |
       v             v               v
      Kino           B2          (future B5)
       |             |               |
       +-------------+---------------+
                     |
                     v
               Rendered preview
                     |
                     v
             QA + scoped repair
                     |
                     v
             Human preview approval
                     |
                     v
                Full export

### Architectural rule

Storyboard is the shared source of truth. Renderer-specific output is derived:
- Kino adapter compiles Storyboard + animation plan into scenes.js and Kino project inputs.
- B2 adapter compiles Storyboard + art layers into the B2 manifest accepted by the existing Autopilot runtime.
- A future B5 adapter may map the same narrative/shot intent to its dedicated stage/presenter renderer, but only after its capabilities and schema mapping are separately proven.

Do not put Kino method names, B2 layer coordinates or B5 stage implementation details in the canonical Storyboard schema. Store them in renderer-specific compilation artifacts and diagnostics.

---

## 5. Canonical project artifacts

Keep studio.json as the small project index and compatibility layer. Store large/editable artifacts in project subdirectories. Existing projects must continue loading.

Proposed layout for new Cinematic projects:

    app/data/<project-id>/
      studio.json
      source/
        script.txt
        parsed-script.json
      story/
        analysis.json
        beats.json
        characters.json
        style-bible.json
      storyboard/
        storyboard.json
        review.json
        contact-sheet/
      audio/
        narration.wav
        lines/
        audio-plan.json
        captions.json
      animation/
        animation-plan.json
      assets/
        manifest.json
        characters/
        environments/
        props/
        generated/
      render/
        kino/
          scenes.js
          brief.json
          director-prompt.txt
          check-report.json
        b2/
          project.json
          source-art/
      qa/
        static-report.json
        semantic-report.json
        visual-report.json
        audio-report.json
        repair-log.json
      output/
        preview.mp4
        film.mp4
        film.srt
        film.vtt
        contact-sheet.png
        export-report.json
      usage/
        ai-calls.jsonl
        cost-summary.json

Rules:
1. Use relative paths within the project artifact tree; validate all paths stay inside the project root.
2. Keep generated source artwork editable where possible (SVG/JSON/drawing source); keep the rendered raster layer as a derived artifact.
3. Every asset records a stable ID, local path, content hash, media type, dimensions, style/profile, source/provenance, license/usage note and generation metadata when applicable.
4. Never store API keys or credentials in project artifacts.
5. Preserve legacy paths and files for existing Template/Kino projects; migration must be lazy and reversible.
6. Large audio and image files are not duplicated when an unchanged content hash can be referenced safely within the same project.

---

## 6. Storyboard contract (schema v1 proposal)

The first implementation should validate a small, explicit schema. Expand only when a real renderer or editing workflow needs a new field. Use JSON Schema or equivalent runtime validation with versioned migrations.

### 6.1 Example

~~~json
{
  "schema_version": 1,
  "project_id": "why-we-procrastinate",
  "title": "Vì sao ta trì hoãn",
  "language": "vi",
  "format": { "ratio": "16:9", "width": 1920, "height": 1080, "fps": 30 },
  "style_bible_id": "style-cinematic-stickman-v1",
  "narration": {
    "artifact": "audio/narration.wav",
    "duration_seconds": 900.0,
    "timing_source": "ffprobe-and-cue-concatenation"
  },
  "scenes": [
    {
      "id": "scene-001",
      "title": "The avoidance loop",
      "story_beat": "conflict",
      "purpose": "Show the gap between intending to work and avoiding the task",
      "location_id": "home-desk",
      "continuity_group": "bedroom-morning",
      "shots": [
        {
          "id": "shot-001-a",
          "start_seconds": 0.0,
          "end_seconds": 4.8,
          "narration_refs": [{ "cue_id": "cue-003", "anchor": "when-she-opens-the-laptop" }],
          "visual": {
            "subject": "Mai",
            "action": "opens_laptop_then_hesitates",
            "focal_subject": "laptop-screen",
            "shot_size": "medium",
            "composition": "subject-right-negative-space-left",
            "camera": { "movement": "slow-push", "reason": "Reveal the distracting notifications" },
            "environment_id": "home-desk",
            "prop_ids": ["laptop-01", "phone-01"]
          },
          "acting": {
            "emotion": "avoidant",
            "motion_intent": "hesitation",
            "phases": ["anticipation", "action", "reaction", "settle"]
          },
          "contacts": [
            {
              "actor_id": "Mai",
              "actor_anchor": "right-hand",
              "target_id": "laptop-01",
              "target_anchor": "trackpad",
              "relation": "touch"
            }
          ],
          "caption_refs": ["caption-003"],
          "sound_events": ["sfx-notification-01"],
          "continuity": {
            "keep_character_design": true,
            "keep_location": true,
            "carry_props_from_previous_shot": ["laptop-01"]
          },
          "review": { "status": "pending", "notes": [] }
        }
      ]
    }
  ]
}
~~~

This is illustrative, not a final fixed API. Names and required fields must be normalized before implementation.

### 6.2 Required data concepts

- Narrative: act/beat, story purpose, setup/conflict/escalation/payoff/resolution where applicable.
- Scene: location, time-of-day, characters, set continuity and narrative intent.
- Shot: stable ID, timeline, narration/cue references, visual subject, action, focal point, camera, composition and transitions.
- Acting: character intent, expression, pose/motion phases and whether the event is physical or graphic.
- Contacts: declarative actor/target anchor relationship; not a claim that all renderers can solve the constraint.
- Captions: semantic phrase, start/end timing, speaker and style profile.
- Sound: event ID, intended source/material/action, timing anchor, ambience/music intent and mix priority.
- Continuity: character wardrobe/design, prop ownership/state, environment and screen direction.
- Review: status, reviewer, notes, timestamp and the exact Storyboard fingerprint reviewed.

### 6.3 Timing strategy

Storyboard structure must not be derived from fixed word counts alone.

1. Parse the script into semantic cues as today.
2. Generate a first-pass beat/shot plan using estimated durations.
3. Generate/reuse VieNeu voice lines and assemble narration.
4. Align shots and captions to actual cue/audio timings.
5. Preserve shot boundaries unless a timing adjustment makes the shot invalid; never silently rewrite story intent during timing alignment.
6. Show timing uncertainty to the user when exact word alignment is unavailable. Do not pretend a cue anchor is frame-accurate unless it is measured.

A narration cue may span multiple shots. A shot may combine consecutive cues when the visual idea legitimately continues across them. The Storyboard controls this relationship.

### 6.4 Renderer capability map

Create a versioned capability registry per adapter. For each feature state:
- supported natively;
- supported through a deterministic helper;
- approximate/degraded;
- unsupported.

Examples: character rig, hand/object contact, prop transforms, camera movement, parallax, layered backgrounds, semantic caption overlays, sound events, chapter rendering and per-shot repair.

If a Storyboard requests an unsupported capability, the adapter must either provide an explicit fallback or return a visible warning. It must not silently invent an engine API or claim the requested action was rendered.

---

## 7. Workflow and approval model

Proposed states:

    draft
      -> analyzed
      -> storyboard_ready
      -> storyboard_approved
      -> render_plan_ready
      -> preview_ready
      -> preview_approved
      -> rendering
      -> completed

A rejected Storyboard returns to storyboard_ready. A rejected preview returns to render_plan_ready or storyboard_ready depending on the finding.

### Approval invariants

- Storyboard approval is bound to the hash of the canonical Storyboard + Style Bible + relevant script revision.
- Preview approval is bound to the exact rendered preview and its input fingerprint.
- Any material change to an approved artifact invalidates only approvals that depend on it.
- Script, narration, storyboard, style, animation, assets and renderer configuration need separate fingerprints/dependency edges; a music gain edit should not regenerate TTS or rewrite the Storyboard.
- Human approval and automated QA are separate fields. Automated QA cannot write a human approval.
- Do not reuse the current reviewer.independent flag to mean the app author or user is independent. Replace it with explicit author/reviewer roles in a versioned migration.

### Repair policy

- Repair the smallest scope possible: field, caption, action, shot, scene, or whole project.
- Provide the AI only the failing shot, related assets/capabilities, relevant narration and continuity context—not the entire 15-minute project by default.
- Maximum automatic repair attempts must be configurable and bounded.
- Every repair produces a new artifact hash and a diff/reason.
- If a repair changes story meaning, character identity, factual claims or an approved neighboring event, send it back for human review.
- A passing static validator does not equal visual acceptance.

---

## 8. Implementation phases

Each phase is a mergeable increment. Finish its exit criteria before moving to the next phase. Do not implement all proposed modules at once.

### Phase 0 — Baseline and benchmark

**Purpose:** create a repeatable comparison point before changing the visual pipeline.

Files:
- app/package.json
- app/tests/*
- docs/plans/ (this plan and benchmark notes)
- app/server/director.mjs
- app/server/pipeline.mjs

Tasks:
1. Run the existing app test suite and record the result.
2. Create one representative benchmark script with narration, multiple speakers, emotional changes, a physical interaction, an explanatory diagram/data point and a clear ending.
3. Produce a short benchmark (60–90 seconds) through current Template and current Kino path.
4. Preserve input script, VO/audio hashes, prompts, generated scene/manifest files, output MP4, contact sheet, validation logs and API usage.
5. Record hardware/OS, Kino/runtime versions, dimensions, FPS, render time, model ID, input/output tokens, retries and any external asset spend.
6. Human-review both outputs using the same scorecard.

Scorecard (score 1–5 with evidence, not an unsupported overall grade):
- story-to-picture correspondence;
- shot variety and composition;
- character acting and emotional readability;
- contact/prop ownership;
- environment depth and continuity;
- pacing and visual progression;
- caption timing/readability;
- audio clarity and sound design;
- technical stability.

**Exit criteria:** benchmark artifacts are reproducible and the current baseline is documented. No quality score is treated as a fact without human review.

### Phase 1 — Project artifacts, schema and fingerprints

Primary files:
- app/server/projects.mjs
- app/server/config.mjs
- app/server/util.mjs
- app/server/index.mjs
- app/tests/*

New modules (keep initial scope small):
- app/server/cinematic/schema.mjs
- app/server/cinematic/artifact-store.mjs
- app/server/cinematic/fingerprint.mjs
- app/server/cinematic/state-machine.mjs

Tasks:
1. Introduce a versioned Cinematic project/artifact schema without deleting schema-1 compatibility.
2. Add lazy migration/read adapters for legacy studio.json records.
3. Create safe project-local artifact read/write helpers with atomic writes and path traversal protection.
4. Define stable IDs and deterministic JSON canonicalization before hashing.
5. Implement dependency fingerprints for script, narration, Storyboard, Style Bible, animation, audio mix, renderer and export.
6. Split user approvals from automated QA state.
7. Add unit tests for migrations, path safety, hash stability, approval invalidation and legal state transitions.

**Exit criteria:** existing Template/Kino projects still load; new artifacts are versioned, stored safely and fingerprinted deterministically.

### Phase 2 — Story Intelligence and Storyboard generation

Primary files:
- app/server/director.mjs
- app/server/text.mjs
- app/server/ai.mjs
- app/server/casting.mjs
- app/server/index.mjs

New modules:
- app/server/cinematic/story-analyzer.mjs
- app/server/cinematic/style-bible.mjs
- app/server/cinematic/storyboard-generator.mjs
- app/server/cinematic/storyboard-validator.mjs

Tasks:
1. Separate story analysis from renderer code generation.
2. Generate structured JSON only: story beats, character bible, scene list and shot list.
3. Require each shot to explain its narrative purpose and the visual information it adds.
4. Give the AI a versioned Style Bible and capability summary.
5. Use semantic shot boundaries rather than fixed clip word limits.
6. For long scripts, analyze in coherent chapters while preserving a project-wide beat/character/continuity summary.
7. Validate IDs, time ranges, required fields, narration coverage, asset references, continuity references and unsupported requests.
8. Store prompt version, model ID and provider usage for each AI call.
9. Make AI output repair schema errors before it reaches the editor; do not ask the model to generate Kino JS at this stage.

**Exit criteria:** the same script and configuration can produce a valid, inspectable Storyboard artifact; invalid output gives actionable validation errors and does not reach rendering.

### Phase 3 — Storyboard Review UI

Primary files:
- app/web/index.html
- app/web/app.js
- app/web/style.css
- app/server/index.mjs
- app/server/jobs.mjs

New frontend modules (vanilla ES modules; no framework migration):
- app/web/cinematic/storyboard-view.js
- app/web/cinematic/shot-editor.js
- app/web/cinematic/review-state.js

Tasks:
1. Add a Storyboard tab/panel to the current Studio.
2. Show scene grouping, shot cards, timing, narration text, character/props, composition, camera and action intent.
3. Generate a contact sheet/preview board from available visual references or placeholder layout; label placeholders clearly.
4. Allow edits to shot purpose, subject/action, composition, camera, timing, captions, environment and prop references.
5. Support approve/reject with a note at project, scene or shot scope.
6. Support regenerate-one-shot with its neighboring continuity context; do not regenerate the entire project by default.
7. Display the Storyboard fingerprint and invalidate approval when a material edit occurs.
8. Preserve the current Template and Kino controls during rollout.

Initial API proposal:
- POST /api/projects/:id/analyze
- POST /api/projects/:id/storyboard/generate
- GET /api/projects/:id/storyboard
- PUT /api/projects/:id/storyboard
- POST /api/projects/:id/storyboard/approve
- POST /api/projects/:id/storyboard/reject
- POST /api/projects/:id/storyboard/shots/:shotId/regenerate

Use the existing job/SSE mechanism for long-running AI tasks; do not block HTTP requests while generating a 15-minute Storyboard.

**Exit criteria:** user can inspect and edit the Storyboard in the browser, approve an exact fingerprint, and cannot start Cinematic rendering until the Storyboard is approved.

### Phase 4 — Kino compiler and Cinematic animation

Primary files:
- app/server/director.mjs
- app/server/kino.mjs
- app/server/kino-catalog.mjs
- app/server/pipeline.mjs
- app/server/index.mjs
- app/tests/*

New modules:
- app/server/cinematic/animation-director.mjs
- app/server/cinematic/contact-constraints.mjs
- app/server/cinematic/adapters/kino-adapter.mjs
- app/server/cinematic/adapters/kino-compiler.mjs
- app/server/cinematic/adapters/kino-capabilities.mjs

Tasks:
1. Build a Kino adapter that accepts approved Storyboard + Style Bible + animation plan.
2. Keep the existing catalog as the authority for verified Kino presets, props, poses and methods.
3. Generate renderer-specific scenes.js as a derived artifact; never treat it as the canonical Storyboard.
4. Compile one visual shot into one or more Kino scene/action units as required by the verified engine API. Do not force one dialogue clip to equal one scene.
5. Introduce a camera grammar with reasons and constraints: wide, medium, close-up, static, push, pull, pan, follow, motivated shake/whip. The adapter may map unsupported camera intent to an explicit fallback.
6. Introduce declarative contact constraints: actor anchor, target anchor, relation, start/end and ownership. Initially map supported cases to verified Kino hold/reach/point/tap/prop APIs. Do not build a general-purpose solver until the observed cases justify it.
7. Add animation phases where appropriate: anticipation, action/contact, reaction, follow-through and settle. Allow simple actions to omit unnecessary phases.
8. Enforce character size, screen bounds, focal hierarchy, prop ownership, layer order and cut continuity where measurable.
9. Keep syntax check, Kino check and bounded repair loop. Record code-generation and repair token usage.
10. Keep the old directFilm path available behind a legacy mode until the new adapter passes the benchmark.

**Exit criteria:** approved Storyboard compiles into valid Kino scenes, passes syntax/Kino checks and produces a reviewable preview without requiring manual edits to generated code.

### Phase 5 — Visual QA and shot repair

Primary files:
- app/server/pipeline.mjs
- app/server/render-worker.mjs
- app/server/jobs.mjs
- app/server/index.mjs
- app/tests/*

New modules:
- app/server/cinematic/qa/static-qa.mjs
- app/server/cinematic/qa/semantic-qa.mjs
- app/server/cinematic/qa/visual-qa.mjs
- app/server/cinematic/qa/continuity-qa.mjs
- app/server/cinematic/qa/repair-planner.mjs

Tasks:
1. Static QA: schema, time coverage, missing assets, unsupported capabilities, bounds and required IDs.
2. Semantic QA: compare narration meaning and intended visual action; highlight claims that need source verification rather than inventing evidence.
3. Visual QA: create contact sheets and inspect decoded frames from the actual encoded MP4; compare findings to shot intent.
4. Continuity QA: character design, location, prop state/ownership, screen direction and transitions.
5. Record findings per shot with severity, evidence frame/time, rationale and suggested repair.
6. Automatically repair only bounded, low-risk issues. Escalate story/identity/factual changes to human review.
7. Check whether Kino supports scoped render/reuse. If it does not, report the limitation and keep full render; do not claim shot-only rendering or caching that the engine does not provide.
8. Never let the AI author mark its own visual review as independently passed.

**Exit criteria:** a preview has a structured QA report; failures point to specific shots and can be sent through a bounded repair cycle; human approval remains required.

### Phase 6 — Audio and caption direction

Primary files:
- app/server/audio.mjs
- app/server/narration.mjs
- app/server/subtitles.mjs
- app/server/director.mjs
- app/server/pipeline.mjs

New modules:
- app/server/cinematic/audio-director.mjs
- app/server/cinematic/caption-director.mjs
- app/server/cinematic/audio-validator.mjs

Tasks:
1. Keep existing VieNeu line generation and cache.
2. Use actual generated narration durations as the timing authority.
3. Generate semantic caption groups and align them to cue/word timing where available.
4. Support renderer-specific caption profiles. Do not force keyword highlighting or karaoke captions; default to the selected Style Bible.
5. Plan ambience, SFX and music as separate semantic events with source/provenance and gain metadata.
6. Avoid duplicate effects when input audio is already mixed.
7. Validate clipping, silence gaps, narration intelligibility, caption overlap and missing caption coverage.
8. Preserve the current explicit music-omitted behavior for legacy projects. New Cinematic projects may opt in to licensed music; never silently add unlicensed tracks.

**Exit criteria:** audio/caption changes are separately fingerprinted; visual-only edits do not regenerate narration; final mix and subtitle reports are exportable.

### Phase 7 — B2 renderer experiment

Primary files:
- app/server/manifest.mjs
- app/server/render-worker.mjs
- app/server/pipeline.mjs
- app/server/config.mjs
- app/tests/*

New modules:
- app/server/cinematic/adapters/b2-adapter.mjs
- app/server/cinematic/adapters/b2-capabilities.mjs

Tasks:
1. Reuse the same approved benchmark Storyboard and narration as the Kino run.
2. Reuse the current Autopilot runtime through the worker boundary.
3. Do not reuse the current B1 manifest builder unchanged: it emits B1 pose-atlas layers. Create a B2-specific compiler that emits B2-compatible illustrated image layers and style settings.
4. Use B2's warm-paper, fine-ink, muted-but-varied color and ivory caption-label contract; preserve its caption and audio rules.
5. Create story-specific local layered assets with editable source, provenance and hashes.
6. Run runtime validation and inspect the actual encoded MP4; a valid manifest or static style board is not proof of motion/quality.
7. Compare B2 and Kino using the same human scorecard, story, narration length, output ratio and review conditions.
8. Record asset authoring time, generation cost, cache reuse, render time and revision count.

**Exit criteria:** evidence-based decision to keep B2 experimental, promote it to a supported renderer, or stop investment. No automatic switch based on a single attractive still.

### Phase 8 — Production hardening and export

Primary files:
- app/server/projects.mjs
- app/server/pipeline.mjs
- app/server/render-worker.mjs
- app/server/index.mjs
- app/web/*
- app/tests/*

Tasks:
1. Add recovery behavior for interrupted jobs and incomplete artifacts.
2. Ensure all long tasks support cancellation and structured progress events.
3. Add export manifest containing source revision, style/renderer version, asset hashes, voice metadata, caption files, QA results and approvals.
4. Export MP4, SRT, VTT, thumbnail/contact sheet and project report.
5. Add project duplication/version snapshots before destructive regeneration.
6. Add storage cleanup for temporary artifacts without deleting approved source assets.
7. Document local setup, required runtime versions, model configuration and known limitations.

**Exit criteria:** existing project workflows remain usable; a new Cinematic project can move from script to approved Storyboard, preview, human review and final export with traceable artifacts.

---

## 9. File-level change map

| Existing file | Planned responsibility |
|---|---|
| app/server/projects.mjs | Schema compatibility, artifact references, approval semantics and project state |
| app/server/pipeline.mjs | Orchestrate legacy paths and new Cinematic stages without mixing their internals |
| app/server/index.mjs | Add versioned Storyboard/QA APIs |
| app/server/jobs.mjs | Reuse job progress/cancellation for analysis, storyboard, compile, QA and render |
| app/server/ai.mjs | Per-task model configuration, prompt version and usage capture |
| app/server/director.mjs | Gradually split AI story planning from Kino compilation; keep legacy directFilm until replacement passes |
| app/server/kino-catalog.mjs | Verified renderer capability metadata |
| app/server/kino.mjs | Thin execution/check/build boundary; avoid putting Storyboard rules here |
| app/server/planner.mjs | Preserve current Template planner; do not overload it with cinematic narrative planning |
| app/server/manifest.mjs | Preserve B1 behavior; add a separate B2 compiler rather than changing B1 output accidentally |
| app/server/render-worker.mjs | Keep child-process isolation; route to runtime/adapter with explicit style and schema |
| app/server/narration.mjs, audio.mjs, subtitles.mjs | Actual timing, audio tracks and semantic caption outputs |
| app/web/index.html | Add Storyboard/Review UI shell |
| app/web/app.js | Keep existing app working; split new Cinematic UI into small vanilla modules |
| app/web/style.css | Add isolated Storyboard/editor styles without destabilizing existing screens |
| app/tests/*.test.mjs | Regression tests for legacy and new artifact/workflow contracts |

### Suggested initial module layout

Start small and split only when responsibilities become hard to test:

    app/server/cinematic/
      schema.mjs
      artifact-store.mjs
      fingerprint.mjs
      state-machine.mjs
      story-analyzer.mjs
      style-bible.mjs
      storyboard-generator.mjs
      storyboard-validator.mjs
      animation-director.mjs
      contact-constraints.mjs
      orchestrator.mjs
      adapters/
        kino-adapter.mjs
        kino-compiler.mjs
        kino-capabilities.mjs
        b2-adapter.mjs
        b2-capabilities.mjs
      qa/
        static-qa.mjs
        semantic-qa.mjs
        visual-qa.mjs
        continuity-qa.mjs
        repair-planner.mjs

Do not create all these files in the first PR. Phase 1 should introduce only schema/storage/fingerprint/state-machine contracts.

---

## 10. API and job behavior

New API routes should be additive and project-scoped:

| Method | Route | Purpose |
|---|---|---|
| POST | /api/projects/:id/analyze | Run script intelligence |
| POST | /api/projects/:id/storyboard/generate | Generate/update Storyboard |
| GET | /api/projects/:id/storyboard | Read canonical Storyboard |
| PUT | /api/projects/:id/storyboard | Save user edits |
| POST | /api/projects/:id/storyboard/approve | Approve exact Storyboard fingerprint |
| POST | /api/projects/:id/storyboard/reject | Reject with notes |
| POST | /api/projects/:id/storyboard/shots/:shotId/regenerate | Regenerate one shot with continuity context |
| POST | /api/projects/:id/animation/plan | Generate animation plan |
| POST | /api/projects/:id/compile | Compile through selected renderer adapter |
| POST | /api/projects/:id/qa | Run selected QA checks |
| POST | /api/projects/:id/repair | Repair selected findings |
| GET | /api/projects/:id/artifacts | List project artifacts and hashes |

Long-running operations must use jobs/SSE and support cancellation. Mutating requests must validate the project ID, current state and expected fingerprint. Use optimistic concurrency or an expected revision to avoid overwriting a newer Storyboard edit.

---

## 11. AI model routing, token budget and cost accounting

Keep DeepSeek-compatible configuration, but do not hardcode a specific model name into Storyboard logic.

Proposed task classes:
- script analysis;
- beat/shot planning;
- Storyboard regeneration;
- animation planning;
- renderer code compilation;
- QA/repair.

Tasks:
1. Add task-level model configuration with a global fallback.
2. Default routine structured planning to the lower-cost configured model.
3. Allow a stronger model only for tasks where benchmark evidence shows a material improvement.
4. Record provider, model, prompt version, input/output/cache tokens, latency, retries and request ID when supplied by provider.
5. Estimate cost using a versioned pricing table, but label estimates clearly; store actual provider charge when available.
6. Set per-project and per-stage token budgets; warn before exceeding them.
7. Cache deterministic/unchanged task outputs using input artifact hashes and prompt/model version.
8. Regenerate only changed shots where safe; include only relevant continuity context in the request.
9. Track failed/repaired generation cost separately from first-pass cost.

No fixed cost per 15-minute video is promised in this plan. Establish a real baseline from provider usage records in Phase 0, then compare cost per finished minute and cost per accepted shot.

---

## 12. PR sequence and merge gates

Use small pull requests. Do not combine UI, renderer and project migration in one large change.

| PR | Scope | Must pass before merge |
|---|---|---|
| PR-00 | Benchmark script, baseline artifacts and scorecard | Existing tests + reproducible baseline |
| PR-01 | Cinematic schema, artifact store, fingerprints and state machine | Schema/migration/path/hash/approval tests |
| PR-02 | Story analysis + Storyboard JSON generation | Valid schema, deterministic validators, prompt/usage logs |
| PR-03 | Storyboard API and Web Review UI | Edit/reject/approve flow and fingerprint invalidation |
| PR-04 | Kino adapter/compiler from approved Storyboard | Kino syntax/check + benchmark preview |
| PR-05 | Animation plan, contact constraints and camera grammar | Unit tests + physical interaction review cases |
| PR-06 | Visual/semantic QA and bounded repair | Actual MP4 QA findings and human review |
| PR-07 | Audio/caption director integration | Timing, caption and mix checks |
| PR-08 | B2 adapter experiment | Same-story benchmark and comparison report |
| PR-09 | Recovery/export/hardening | End-to-end regression and documented limitations |

### Rules for every PR

- Include tests for new logic and regression tests for changed legacy behavior.
- Do not silently change the Template output while working on Cinematic mode.
- Do not update or replace existing approved sample media as part of a routine refactor.
- Do not change Skill runtime internals without a separate scoped design and explicit compatibility tests.
- Include screenshots/contact sheets or output clips for visual changes where available.
- State what was not tested. A code check is not a visual pass.
- Update this plan with completed status, actual file paths and evidence; do not mark phases complete based only on implementation.

---

## 13. Definition of done

A Cinematic release candidate is not done until all applicable checks pass:

### Functional
- [ ] Existing Template project can still generate preview and full export.
- [ ] Existing Kino workflow can still run during migration.
- [ ] New project can analyze a script and generate a valid Storyboard.
- [ ] User can edit, approve and reject Storyboard shots in Web UI.
- [ ] Storyboard approval is fingerprint-bound.
- [ ] Kino adapter compiles only verified engine capabilities.
- [ ] VieNeu audio cache is reused when text/voice/settings have not changed.
- [ ] Preview approval is bound to exact preview inputs/output.
- [ ] Export contains MP4, SRT/VTT and reports.

### Visual/story
- [ ] Every shot has a purpose and a meaningful visual subject/action.
- [ ] Shot variety is intentional, not random camera movement.
- [ ] Character identity, wardrobe and environment continuity are preserved where required.
- [ ] Physical contacts/prop ownership are visibly credible or explicitly marked unsupported/degraded.
- [ ] No recurring empty/static slide formula across unrelated shots.
- [ ] Caption groups are semantic, timed and readable.
- [ ] Actual encoded output has been watched at normal speed with sound by a human reviewer.

### Reliability/cost
- [ ] Errors identify the stage, shot and actionable cause.
- [ ] Cancellation works for all long-running jobs.
- [ ] Repair attempts are bounded and recorded.
- [ ] AI usage is recorded per stage and per project.
- [ ] Asset provenance and hashes are retained.
- [ ] No API key or private credential is written into artifacts/logs.
- [ ] Renderer limitations and untested behavior are explicit.

---

## 14. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Storyboard becomes too complex before a working preview exists | Build a narrow schema and vertical slice first: one short script, one approved Storyboard, one Kino preview |
| LLM produces attractive prose but weak visual plans | Require shot purpose/action/composition and inspect actual frames; use human review |
| One 15-minute prompt exceeds context/output budgets | Plan in chapters with project-level summaries and continuity references |
| Scene/shot boundaries drift after TTS | Align to actual VieNeu audio durations; keep narration refs separate from shot IDs |
| Kino API or behavior differs from prompt assumptions | Use kino-catalog and Kino checks as authority; test adapter on small fixtures |
| B2 needs many new illustrations | Run a limited benchmark and measure asset authoring cost before committing to full production support |
| Contact solver turns into a large physics project | Start with declarative constraints and a small set of verified Kino helper mappings |
| QA claims visual quality without inspecting output | Separate static validation, AI findings and actual human playback review |
| Fingerprint invalidation causes unnecessary regeneration | Use dependency-scoped fingerprints rather than one global project hash |
| Refactor breaks working Studio paths | Additive routes, legacy mode and regression tests at each PR |

---

## 15. First execution checklist

Start with PR-00 only. Do not begin by creating the full cinematic directory tree.

- [ ] Confirm branch and current repository revision.
- [ ] Run app tests and record baseline.
- [ ] Prepare one fixed 60–90 second benchmark script.
- [ ] Render through existing Template path.
- [ ] Render through existing Kino path.
- [ ] Capture decoded contact sheets and preserve generated source artifacts.
- [ ] Record DeepSeek model, tokens, retries, latency and estimated API cost.
- [ ] Record VieNeu cache hit/miss and render duration separately.
- [ ] Review both outputs with the same human scorecard.
- [ ] Write the benchmark results into a separate dated report.
- [ ] Only then freeze the first Storyboard schema for PR-01.

**Recommended immediate next task:** implement PR-00 benchmark and write down observed behavior. Do not start the UI or renderer rewrite until the baseline and the first Storyboard contract are agreed.

---

## 16. Source references

Repository files used to ground this plan:
- app/server/director.mjs
- app/server/ai.mjs
- app/server/pipeline.mjs
- app/server/planner.mjs
- app/server/manifest.mjs
- app/server/render-worker.mjs
- app/server/projects.mjs
- app/server/jobs.mjs
- app/server/kino.mjs
- app/server/kino-catalog.mjs
- app/server/index.mjs
- app/web/index.html
- app/web/app.js
- app/web/style.css
- app/package.json
- docs/plans/2026-11-18-stickman-studio.md
- skills/directing-stickman-videos/references/autopilot-runtime.md
- skills/directing-stickman-videos/references/b2-colorful-handdrawn.md
- skills/directing-stickman-videos/references/b5-character-explainer.md
- skills/directing-stickman-videos/references/mode-execution-boundaries.md

