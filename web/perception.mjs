// 浏览器端 30fps 快速感知：Face Landmarker 关键点与 blendshape 提取 + 自然对视状态机。

export function extractFaceSignals(landmarks, blendshapes = []) {
  if (!Array.isArray(landmarks) || landmarks.length < 363) return null
  const lOut = landmarks[33], lIn = landmarks[133]
  const rIn = landmarks[362], rOut = landmarks[263]
  const nose = landmarks[1]
  if (!lOut || !lIn || !rIn || !rOut) return null

  const lx = (lOut.x + lIn.x) / 2, ly = (lOut.y + lIn.y) / 2
  const rx = (rIn.x + rOut.x) / 2, ry = (rIn.y + rOut.y) / 2
  const cx = (lx + rx) / 2, cy = (ly + ry) / 2
  const faceSize = Math.hypot(rx - lx, ry - ly)

  // 水平镜像，使 Bobo 视线方向与屏幕前用户一致
  const gaze = [Math.max(0, Math.min(1, 1 - cx)), Math.max(0, Math.min(1, cy))]
  const yawOffset = nose ? Math.abs(nose.x - cx) / Math.max(0.01, faceSize) : 0
  const lookingAtScreen = yawOffset < 0.35

  const scores = Object.create(null)
  for (const item of blendshapes) {
    if (item && typeof item.categoryName === 'string') scores[item.categoryName] = item.score || 0
  }
  const smile = ((scores.mouthSmileLeft || 0) + (scores.mouthSmileRight || 0)) / 2
  const frown = ((scores.browDownLeft || 0) + (scores.browDownRight || 0)) / 2
  const eyeBlink = ((scores.eyeBlinkLeft || 0) + (scores.eyeBlinkRight || 0)) / 2

  return {
    gaze,
    faceSize: Math.round(faceSize * 1000) / 1000,
    lookingAtScreen,
    smile: Math.round(smile * 1000) / 1000,
    frown: Math.round(frown * 1000) / 1000,
    eyeBlink: Math.round(eyeBlink * 1000) / 1000
  }
}

// 自然对视：直视超过 3.5~5.5 秒后短暂害羞移开 1.2 秒，避免像监控摄像头死盯。
export class NaturalGaze {
  stareSince = null
  avertUntil = 0
  avertOffset = [0.22, 0.14]
  stareLimit = 4200

  apply(gaze, lookingAtScreen, now = Date.now()) {
    if (!gaze) {
      this.stareSince = null
      return null
    }
    if (now < this.avertUntil) {
      return [
        Math.max(0.05, Math.min(0.95, gaze[0] + this.avertOffset[0])),
        Math.max(0.05, Math.min(0.95, gaze[1] + this.avertOffset[1]))
      ]
    }
    if (!lookingAtScreen) {
      this.stareSince = null
      return gaze
    }
    if (this.stareSince == null) this.stareSince = now
    if (now - this.stareSince >= this.stareLimit) {
      this.stareSince = null
      this.avertUntil = now + 1200
      const dir = (now % 2 === 0) ? 1 : -1
      this.avertOffset = [dir * 0.2, 0.14]
      this.stareLimit = 3500 + (now % 2000)
      return [
        Math.max(0.05, Math.min(0.95, gaze[0] + this.avertOffset[0])),
        Math.max(0.05, Math.min(0.95, gaze[1] + this.avertOffset[1]))
      ]
    }
    return gaze
  }
}

const VISION_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21'
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task'

export async function createFaceTracker(timeoutMs = 4000) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null
  try {
    const load = (async () => {
      const mod = await import(/* @vite-ignore */ VISION_CDN + '/vision_bundle.mjs')
      const fileset = await mod.FilesetResolver.forVisionTasks(VISION_CDN + '/wasm')
      return mod.FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true
      })
    })()
    const landmarker = await Promise.race([
      load,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), timeoutMs))
    ])
    return {
      detect(video, now) {
        const res = landmarker.detectForVideo(video, now)
        const lm = res?.faceLandmarks?.[0]
        if (!lm) return null
        const bs = res?.faceBlendshapes?.[0]?.categories || []
        return extractFaceSignals(lm, bs)
      },
      close() {
        landmarker.close()
      }
    }
  } catch {
    return null
  }
}
