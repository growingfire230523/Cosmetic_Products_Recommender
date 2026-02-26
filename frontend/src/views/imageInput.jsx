import React, { useEffect, useState } from 'react';
import { uploadImage } from '../controllers/actions'

import WebcamCapture from './Components/webCam'
import Form from './Form'
import FaceIssuesPreview from './Components/FaceIssuesPreview'

// MUI
import Grid from '@mui/material/Grid';
import Container from '@mui/material/Container';
import Typography from '@mui/material/Typography';

function ImageInput() {
    const [imageSrc, setImageSrc] = useState(null)
    const [prefill, setPrefill] = useState(null)
    const [uploading, setUploading] = useState(false)
    const [uploadError, setUploadError] = useState(null)

    useEffect(() => {
        let cancelled = false;
        const run = async () => {
            if (!imageSrc) return;
            setUploading(true)
            setUploadError(null)
            try {
                const data = await uploadImage(imageSrc);
                if (cancelled) return;
                if (data?.error) {
                    setUploadError(data.error)
                    setPrefill(null)
                } else {
                    setPrefill(data)
                }
            } catch (e) {
                if (cancelled) return;
                setUploadError(e?.message || 'Upload failed')
                setPrefill(null)
            } finally {
                if (!cancelled) setUploading(false)
            }
        }
        run();
        return () => {
            cancelled = true;
        }
    }, [imageSrc])

    return (
        <>
            <Container maxWidth="lg" sx={{ padding: 2 }} alignitems="center">
                <Grid container spacing={2} alignItems="flex-start">
                    <Grid item xs={12} md={6}>
                        {imageSrc ? (
                            <FaceIssuesPreview imageSrc={imageSrc} metrics={prefill} />
                        ) : (
                            <WebcamCapture setImageSrc={setImageSrc} />
                        )}
                    </Grid>
                    <Grid item xs={12} md={6}>
                        {uploadError && (
                            <Typography variant="body2" color="error" sx={{ mb: 1 }}>
                                {uploadError}
                            </Typography>
                        )}

                        <Form
                            prefillData={prefill}
                            title="Your Details"
                            maxWidth={false}
                            sx={{ marginTop: 0 }}
                            disableSubmit={uploading}
                        />
                    </Grid>
                </Grid>
            </Container>
        </>
    )
}

export default ImageInput
