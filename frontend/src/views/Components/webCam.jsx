import React, { useRef, useCallback, useState, useEffect } from "react";
import Webcam from "react-webcam";
import * as faceapi from 'face-api.js';

import './webCam.css';

// MUI
import Button from '@mui/material/Button';
import Grid from '@mui/material/Grid';
import Typography from '@mui/material/Typography';

function getWindowDimensions() {
    const { innerWidth: width, innerHeight: height } = window;
    return {
        width,
        height
    };
}

const aspectRatio = 4 / 3;
// Lenient thresholds (tuned for real-world webcam jitter)
const thresholdPercentFace = 0.25;
const thresholdFaceScore = 0.65;

// Oval guide (normalized coordinates in the video frame)
const OVAL_GUIDE = {
    cx: 0.5,
    cy: 0.52,
    rx: 0.34,
    ry: 0.44,
};

function isPointInsideEllipse(px, py, ellipse) {
    const dx = (px - ellipse.cx) / ellipse.rx;
    const dy = (py - ellipse.cy) / ellipse.ry;
    return (dx * dx + dy * dy) <= 1;
}

function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
}

function computeFrameBrightness(videoEl, canvasEl) {
    if (!videoEl || !canvasEl || videoEl.readyState < 2) return null;

    const w = 64;
    const h = 48;
    canvasEl.width = w;
    canvasEl.height = h;
    const ctx = canvasEl.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.drawImage(videoEl, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);

    let sum = 0;
    const n = w * h;
    for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        // Rec. 709 luma
        sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    return sum / n; // 0..255
}

function useWindowDimensions() {
    const [windowDimensions, setWindowDimensions] = useState(getWindowDimensions());

    useEffect(() => {
        function handleResize() {
            setWindowDimensions(getWindowDimensions());
        }
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    return windowDimensions;
}

const WebcamCapture = ({ setImageSrc, setOnPlay, onPlay }) => {
    const { height: winH, width: winW } = useWindowDimensions();

    // Smaller camera window for the side-by-side layout.
    // Target ~55vh but keep within a sensible range.
    const MAX_CAM_HEIGHT = 420;
    const MIN_CAM_HEIGHT = 260;

    let camHeight = clamp(Math.round(winH * 0.55), MIN_CAM_HEIGHT, MAX_CAM_HEIGHT);
    let camWidth = Math.round(camHeight / aspectRatio);

    // Respect viewport width (esp. on mobile).
    const maxAllowedWidth = Math.round(winW * 0.96);
    if (camWidth > maxAllowedWidth) {
        camWidth = maxAllowedWidth;
        camHeight = Math.round(camWidth * aspectRatio);
    }
    const videoConstraints = {
        height: camHeight,
        width: camWidth,
        facingMode: "user"
    };

    // useEffect( () =>
    //     {
    //         console.log(videoConstraints.height)
    //         console.log(videoConstraints.width)
    //     }, [videoConstraints.height, videoConstraints.width]
    // )
    const webcamRef = useRef(null);
    const brightnessCanvasRef = useRef(null);
    const intervalRef = useRef(null);
    const processingRef = useRef(false);
    const countdownTimerRef = useRef(null);
    const hasCapturedRef = useRef(false);
    const capture = useCallback(
        () => {
            if (hasCapturedRef.current) return;
            const imageSrc = webcamRef.current.getScreenshot();
            console.log(imageSrc)
            hasCapturedRef.current = true;
            setImageSrc(imageSrc)
        }, [webcamRef]
    );

    const [initialising, setInitialising] = useState(false)
    const [modelsReady, setModelsReady] = useState(false)
    useEffect(() => {
        const loadModels = async () => {
            const MODEL_URI = process.env.PUBLIC_URL + '/models';
            setInitialising(true)
            await Promise.all([
                faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URI),
            ]);
            setModelsReady(true)
            setInitialising(false)
            console.log("models imported")
        }
        loadModels();
    }, [])

    useEffect(() => {
        return () => {
            if (intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }
            if (countdownTimerRef.current) {
                clearInterval(countdownTimerRef.current);
                countdownTimerRef.current = null;
            }
        }
    }, [])


    const [faceOK, setFaceOK] = useState(null)
    const [lightingState, setLightingState] = useState('Not Good') // 'Good' | 'Ok' | 'Not Good'
    const [lookStraightState, setLookStraightState] = useState('Not Good')
    const [facePositionState, setFacePositionState] = useState('Not Good')
    const [countdown, setCountdown] = useState(null) // null | 3 | 2 | 1
    const [stableAllSet, setStableAllSet] = useState(false)

    const stableTimerRef = useRef(null)

    const isOkOrGood = (s) => s === 'Ok' || s === 'Good';
    const allSet = modelsReady && isOkOrGood(lightingState) && isOkOrGood(lookStraightState) && isOkOrGood(facePositionState);

    useEffect(() => {
        // Debounce readiness to be more forgiving of momentary jitter.
        if (stableTimerRef.current) {
            clearTimeout(stableTimerRef.current)
            stableTimerRef.current = null
        }

        if (allSet) {
            // Require it to be good for a short time before starting countdown.
            stableTimerRef.current = setTimeout(() => setStableAllSet(true), 650)
        } else {
            // Allow brief drops without immediately cancelling.
            stableTimerRef.current = setTimeout(() => setStableAllSet(false), 650)
        }

        return () => {
            if (stableTimerRef.current) {
                clearTimeout(stableTimerRef.current)
                stableTimerRef.current = null
            }
        }
    }, [allSet])

    useEffect(() => {
        // Start/cancel countdown based on readiness.
        if (!stableAllSet) {
            setCountdown(null)
            if (countdownTimerRef.current) {
                clearInterval(countdownTimerRef.current)
                countdownTimerRef.current = null
            }
            return;
        }

        if (hasCapturedRef.current) return;
        if (countdownTimerRef.current) return;
        if (countdown !== null) return;

        setCountdown(3)
        countdownTimerRef.current = setInterval(() => {
            setCountdown((prev) => {
                if (prev === null) return null;
                if (prev <= 1) {
                    if (countdownTimerRef.current) {
                        clearInterval(countdownTimerRef.current)
                        countdownTimerRef.current = null
                    }
                    // Autocapture when countdown ends
                    setTimeout(() => capture(), 50)
                    return null;
                }
                return prev - 1;
            })
        }, 1000)
    }, [stableAllSet, countdown, capture])

    const guideStroke = allSet ? '#2e7d32' : '#ffffff';
    const handleVideoOnPlay = () => {
        if (typeof setOnPlay === 'function') {
            setOnPlay(true)
        }

        if (intervalRef.current) {
            clearInterval(intervalRef.current);
            intervalRef.current = null;
        }

        intervalRef.current = setInterval(async () => {
            if (!modelsReady) return;
            if (processingRef.current) return;
            processingRef.current = true;

            try {
                let detections = []
                if (webcamRef.current !== null) {
                    detections = await faceapi.detectAllFaces(
                        webcamRef.current.video,
                        new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.5 })
                    );
                }

                // Lighting (simple brightness heuristic)
                const brightness = computeFrameBrightness(webcamRef.current?.video, brightnessCanvasRef.current);
                let nextLightingState = 'Ok';
                if (brightness == null) {
                    nextLightingState = 'Ok';
                } else if (brightness < 45 || brightness > 240) {
                    nextLightingState = 'Not Good';
                } else if (brightness < 70 || brightness > 220) {
                    nextLightingState = 'Ok';
                } else {
                    nextLightingState = 'Good';
                }
                setLightingState(nextLightingState);

                if (detections.length > 1) {
                    setFaceOK("Multiple faces detected")
                    setFacePositionState('Not Good')
                    setLookStraightState('Not Good')
                    return;
                }

                if (!detections[0]) {
                    setFaceOK("No face detected")
                    setFacePositionState('Not Good')
                    setLookStraightState('Not Good')
                    return;
                }

                const det = detections[0];
                const boxArea = Math.round(det.box.height) * Math.round(det.box.width)
                const imageArea = det.imageWidth * det.imageHeight
                const percentFace = boxArea / imageArea

                const cx = (det.box.x + det.box.width / 2) / det.imageWidth;
                const cy = (det.box.y + det.box.height / 2) / det.imageHeight;

                // Common checks
                const scoreOk = det.score >= thresholdFaceScore;
                const insideOvalGood = isPointInsideEllipse(cx, cy, OVAL_GUIDE);
                const insideOvalOk = isPointInsideEllipse(cx, cy, {
                    ...OVAL_GUIDE,
                    rx: OVAL_GUIDE.rx * 1.18,
                    ry: OVAL_GUIDE.ry * 1.18,
                });

                // Face distance / size: Good when within a sweet spot, Ok when slightly off.
                let nextFacePosState = 'Not Good';
                if (!scoreOk || !insideOvalOk) {
                    nextFacePosState = 'Not Good';
                } else {
                    const minOk = clamp(thresholdPercentFace - 0.08, 0.05, 0.9);
                    const minGood = thresholdPercentFace + 0.03;
                    const maxGood = 0.62;
                    const maxOk = 0.72;

                    // also reward being near the oval center
                    const normDx = Math.abs(cx - OVAL_GUIDE.cx) / OVAL_GUIDE.rx;
                    const normDy = Math.abs(cy - OVAL_GUIDE.cy) / OVAL_GUIDE.ry;
                    const normDist = Math.sqrt(normDx * normDx + normDy * normDy);

                    if (insideOvalGood && percentFace >= minGood && percentFace <= maxGood && normDist <= 0.7) {
                        nextFacePosState = 'Good';
                    } else if (percentFace >= minOk && percentFace <= maxOk) {
                        nextFacePosState = 'Ok';
                    } else {
                        nextFacePosState = 'Not Good';
                    }
                }
                setFacePositionState(nextFacePosState);

                // Look straight heuristic: with tinyFaceDetector, use alignment to oval center.
                const dx = Math.abs(cx - OVAL_GUIDE.cx);
                const dy = Math.abs(cy - OVAL_GUIDE.cy);
                let nextLookState = 'Not Good';
                if (!scoreOk || !insideOvalOk) {
                    nextLookState = 'Not Good';
                } else if (dx <= 0.045 && dy <= 0.06) {
                    nextLookState = 'Good';
                } else if (dx <= 0.085 && dy <= 0.11) {
                    nextLookState = 'Ok';
                } else {
                    nextLookState = 'Not Good';
                }
                setLookStraightState(nextLookState);

                // Human-friendly guidance
                if (!scoreOk) {
                    setFaceOK("Blurry / low confidence")
                    return;
                }
                if (nextLightingState === 'Not Good') {
                    setFaceOK("Improve lighting")
                    return;
                }
                if (nextFacePosState === 'Not Good' && insideOvalOk) {
                    setFaceOK("Come closer")
                    return;
                }
                if (!insideOvalOk) {
                    setFaceOK("Center your face in the oval")
                    return;
                }
                if (nextLookState === 'Not Good') {
                    setFaceOK("Look straight")
                    return;
                }

                setFaceOK("OK")
            } finally {
                processingRef.current = false;
            }
        }, 300)
    }

    return (
        <>
            <Grid item>
                <div className="webcamCaptureRoot">
                    <div className="webcamStatusRow">
                        <div className={`webcamStatusPill webcamStatusPill--${lightingState.replace(' ', '').toLowerCase()}`}>
                            <div>Lighting</div>
                            <div>{lightingState}</div>
                        </div>
                        <div className={`webcamStatusPill webcamStatusPill--${lookStraightState.replace(' ', '').toLowerCase()}`}>
                            <div>Face Direction</div>
                            <div>{lookStraightState}</div>
                        </div>
                        <div className={`webcamStatusPill webcamStatusPill--${facePositionState.replace(' ', '').toLowerCase()}`}>
                            <div>Face Position</div>
                            <div>{facePositionState}</div>
                        </div>
                    </div>

                    <Typography variant="h6" component="div" textAlign="center">
                        {initialising ? "Initialising..." : (faceOK || '')}
                    </Typography>

                    <div className="webcamFrame" style={{ maxWidth: videoConstraints.width }}>
                        <Webcam
                            id="webcam"
                            className="webcamVideo"
                            audio={false}
                            height={videoConstraints.height}
                            width={videoConstraints.width}
                            ref={webcamRef}
                            screenshotFormat="image/jpeg"
                            videoConstraints={videoConstraints}
                            onUserMedia={handleVideoOnPlay} />

                        <svg className="webcamOverlay" viewBox="0 0 100 100" preserveAspectRatio="none">
                            <defs>
                                <mask id="oval-cutout">
                                    <rect x="0" y="0" width="100" height="100" fill="white" />
                                    <ellipse
                                        cx={OVAL_GUIDE.cx * 100}
                                        cy={OVAL_GUIDE.cy * 100}
                                        rx={OVAL_GUIDE.rx * 100}
                                        ry={OVAL_GUIDE.ry * 100}
                                        fill="black"
                                    />
                                </mask>
                            </defs>
                            <rect x="0" y="0" width="100" height="100" fill="rgba(0,0,0,0.35)" mask="url(#oval-cutout)" />
                            <ellipse
                                cx={OVAL_GUIDE.cx * 100}
                                cy={OVAL_GUIDE.cy * 100}
                                rx={OVAL_GUIDE.rx * 100}
                                ry={OVAL_GUIDE.ry * 100}
                                fill="none"
                                stroke={guideStroke}
                                strokeWidth="1.4"
                            />
                        </svg>

                        {countdown !== null && (
                            <div className="webcamCountdown" aria-live="polite">
                                {countdown}
                            </div>
                        )}
                    </div>

                    <canvas ref={brightnessCanvasRef} style={{ display: 'none' }} />

                    <Typography variant="body2" component="div" textAlign="center" className="webcamHelpText">
                        Tip: keep your face centered in the oval.
                    </Typography>
                </div>
            </Grid>
            {/* Auto-capture; no manual button */}
        </>
    );
};

export default WebcamCapture