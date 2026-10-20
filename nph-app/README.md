# NPH Companion

**Documentação de manutenção (o que o app é, deploy, infra, thresholds, problemas abertos): [`MANUAL.md`](../MANUAL.md)**

A phone app plus analysis server for patients with **normal pressure hydrocephalus (NPH)** that tracks the
whole tap test / shunt pathway in one place:

| Tab | What it does | Runs where |
| --- | --- | --- |
| **Gait TUG** | Instrumented Timed Up and Go with the phone in the front trouser pocket. Records accelerometer + gyroscope, segments sit-to-stand, walk out, turn, walk back, turn, sit down, counts steps, cadence, turn steps (en bloc), gait speed, step variability. Pre/post tap test responder criteria. | on the phone (offline) |
| **Imaging** | Upload DICOM (or a photo/screenshot of a slice). Window/level viewer, manual Evans index, callosal angle and temporal horn tools, and a server side machine learning assessment: brain/CSF/ventricle segmentation, automatic Evans index, ventricle/brain ratio, callosal angle, DESH proxies, NPH likelihood with per feature contributions and overlay. | viewer on the phone, ML on the server |
| **Cognition** | Digital battery tuned to the iNPH frontal-subcortical profile: Stroop, Trail Making A/B, one-back, simple reaction time, finger tapping, verbal fluency, digit span, plus MMSE/MoCA/FAB/iNPHGS/mRS entry. Pre/post comparison with an executive/psychomotor improvement index. | on the phone |
| **brain4care** | Non-invasive intracranial compliance: enter P2/P1 and time to peak per position (lying/sitting/standing) or import the exported waveform; P1/P2/P3 detection, pulse classes, mean pulse plot, interpretation with literature thresholds, pre/post tap test change. | on the phone (server optional) |
| **Report** | Composite per patient: supporting findings checklist, tap test responses, imaging likelihood, compliance; print to PDF, JSON export. | on the phone |

Everything is stored on the device (IndexedDB) under a pseudonymous patient code; the server is only needed for
imaging machine learning and optional central storage. **Research / decision support tool, not a medical device.**

## Layout

```
nph-app/
  frontend/   Vite + React + TypeScript PWA (installable on iOS/Android, works offline)
  backend/    FastAPI + numpy/scipy/scikit-image/scikit-learn (+ optional PyTorch U-Net)
```

## Quick start

```bash
# backend
cd nph-app/backend
pip install -r requirements.txt
python -m pytest -q                      # 16 tests: phantoms, gait, ICP, API
uvicorn nph_backend.main:app --reload --port 8000

# frontend
cd nph-app/frontend
npm install
npm test                                 # vitest: TUG, ICP and scoring ports
npm run dev                              # http://localhost:5173 (proxies /api to :8000)
npm run build                            # dist/ is served by the API at / when present
```

Or `docker compose up --build` after `npm run build` (API + PWA on port 8000).

## Run it online

`nph-app/Dockerfile` builds the PWA and the API into one image that serves both on `$PORT` (default 8000),
so any container host gives you the HTTPS origin the phone needs:

```bash
docker build -t nph-companion nph-app
docker run -p 8000:8000 -v nph-data:/data nph-companion      # http://localhost:8000
```

Ready made configs: `render.yaml` (Render, free tier, Blueprint), `fly.toml` (Fly.io with a volume),
`deploy/huggingface-space-README.md` (Hugging Face Spaces, Docker SDK) and
`.github/workflows/nph-app-pages.yml` (GitHub Pages for the PWA alone, API URL entered in the app).
Step by step instructions and environment variables: [`deploy/README.md`](deploy/README.md).
The API takes ~15 s to import its scientific stack on first start; health checks allow for that.

### Using it on a phone

Motion sensors and the service worker require **HTTPS** (or `localhost`). Expose the server through a TLS
reverse proxy, a tunnel, or deploy `frontend/dist` to any static host (GitHub Pages, Netlify) and point the
app to the API URL under *Patients → Analysis server*. On iOS open the site in Safari, allow "Motion &
Orientation", then *Share → Add to Home Screen*. On Android Chrome accept the install prompt.

TUG protocol built into the app: phone in the front trouser pocket, patient seated; after the countdown a
long beep starts the recording (stay seated 2 s), a high beep says go; 3 m walk, turn, back, sit; examiner
presses Stop. Phases are found from thigh inclination (gravity vector), turns from the vertical angular rate,
steps from band-passed acceleration; the algorithm is orientation free.

## Analysis details and evidence

**Gait.** Phone based TUG segmentation follows Milosevic 2013, Beyea 2017, the GeoTecINIT smartphone/smartwatch
TUG automation (IEEE JBHI 2024, Apache-2.0) and the MDPI Electronics 2025 adaptive segmentation work.
iNPH gait markers used as indicators: cadence < 100/min, ≥ 3 steps to turn, speed < 0.8 m/s, TUG > 12 s
(fall risk) and > 13.5 s. Tap test responder: TUG ≥ 10 % or ≥ 5 s faster (Ishikawa 2016), ≥ 20 % fewer steps
(Japanese guidelines, 3rd ed.).

**Imaging.** Classical segmentation (skull/soft tissue thresholds on CT, Otsu + k-means on MR/photos, central
vs peripheral CSF split) and 2D features: Evans index (> 0.30; > 0.36 associated with shunt selection),
ventricle/brain area ratio, callosal angle (< 90°, ≤ 71° 95 % specific), Sylvian/convexity CSF ratio (DESH),
temporal horn (≥ 7 mm). Score adapted from the iNPH Radscale (Kockum 2018) and DESH (Hashimoto 2010), mapped
to a likelihood with per feature contributions. Optional learned engines: a 2D U-Net (`ml/train_segmentation.py`)
and a scikit-learn classifier (`ml/train_classifier.py`) trained on your cohort; weights go to
`backend/nph_backend/ml/weights/`. Reference open pipelines found on GitHub:
[UCSB-VRL/NPH_Prediction](https://github.com/UCSB-VRL/NPH_Prediction) (CT, U-Net volumetrics),
[andypotatohy/hydroDetector](https://github.com/andypotatohy/hydroDetector) (MRI, GPL-3, non commercial),
[rongz2227-ux/hydrocephalus-mri-segmentation](https://github.com/rongz2227-ux/hydrocephalus-mri-segmentation),
[0rC0/VentriclesCNN](https://github.com/0rC0/VentriclesCNN). No public pretrained NPH model with a compatible
licence exists, so the repository ships without weights; the rule based engine works out of the box.

**Cognition.** Battery modelled on CoGNIT (Behrens 2014) and the digital battery of Cai et al. 2025 (JMIR,
one-back and Stroop improvement after lumbar drainage predicted shunt outcome; digital cognition + gait AUC 0.92).
Executive sub-functions improve after the tap test and separate iNPH from mimics (Laidet 2015; Kanemoto 2021).
Digital TMT/Stroop correlate 0.77–0.89 with paper versions. Trails use 15 items, so compare within patient.

**brain4care.** Skull micro-deformation sensor giving a surrogate ICP pulse (Brasil 2021 Neurocrit Care
validation). iNPH tap test study: Vilela et al. 2023 (Neuropsychiatr Dis Treat), 28 patients, 5 min
lying/sitting/standing before and after 50 mL LP, tap-test positive group median P2/P1 > 1.0, clearest lying.
Brasil et al. 2025 (Neurocrit Care, 124 patients): P2/P1 0.8 sensitivity 92 %, 1.4 specificity 90 %; TTP 0.3
specificity 92 % for intracranial hypertension. App thresholds: P2/P1 < 1.0 preserved, 1.0–1.2 borderline,
≥ 1.2 reduced; TTP ≥ 0.2 late peak (all configurable in `icp_waveform.py` / `icp.ts`).

## API

| Endpoint | Purpose |
| --- | --- |
| `POST /api/gait/tug/analyze` | IMU samples → phases, steps, cadence, indicators |
| `POST /api/gait/tug/compare` | pre/post responder criteria |
| `POST /api/imaging/assess` | DICOM/PNG/JPEG → segmentation, features, likelihood, overlay PNG |
| `POST /api/imaging/assess-features` | score manual measurements |
| `POST /api/imaging/preview` | windowed PNG of a DICOM (compressed transfer syntaxes need `pylibjpeg`) |
| `POST /api/cognition/score`, `/compare` | scoring and pre/post comparison |
| `POST /api/icp/waveform/analyze`, `/upload`, `/manual` | brain4care waveform / report values |
| `GET /api/reports/{code}/summary` | composite per patient |
| `GET /api/gait/tug/demo`, `/api/icp/demo` | synthetic data |

Interactive docs at `/docs`.

## Training your own models

```bash
python -m nph_backend.ml.train_segmentation --data data/seg --epochs 40      # images/ + masks/ (0 bg, 1 brain, 2 ventricles)
python -m nph_backend.ml.train_classifier --csv data/features.csv           # evans_index,...,label
```

Never commit patient data or identifiable images.
