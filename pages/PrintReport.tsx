
import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { useAppContext } from '../context/AppContext';
import InspectionReport from '../components/InspectionReport';
import Icon from '../components/Icon';
import Button from '../components/Button';
import WhatsappIcon from '../components/icons/WhatsappIcon';
import RefreshCwIcon from '../components/icons/RefreshCwIcon';
import SparklesIcon from '../components/icons/SparklesIcon';
import ReportTranslationModal from '../components/ReportTranslationModal';
import AiAnalysisModal from '../components/AiAnalysisModal';
import Modal from '../components/Modal'; 
import { InspectionRequest, ReportSettings, CustomFindingCategory, Note, RequestStatus, PaymentType, Client, Car, CarMake, CarModel, InspectionType } from '../types';
import DocumentScannerModal from '../components/DocumentScannerModal';
import CameraPage from '../components/CameraPage';
import CameraIcon from '../components/icons/CameraIcon';
import ReactMarkdown from 'react-markdown';
import UploadIcon from '../components/icons/UploadIcon';
import TrashIcon from '../components/icons/TrashIcon';
import CheckCircleIcon from '../components/icons/CheckCircleIcon';
import UserCircleIcon from '../components/icons/UserCircleIcon';
import TechnicianSelectionModal from '../components/TechnicianSelectionModal';
import WhatsAppRecipientModal from '../components/WhatsAppRecipientModal';
import AlertTriangleIcon from '../components/icons/AlertTriangleIcon';
import CalendarClockIcon from '../components/icons/CalendarClockIcon';
import { motion, AnimatePresence } from 'motion/react';
import { pdf } from '@react-pdf/renderer';
import { supabase } from '../lib/supabaseClient';
import { resolveRequestClientName } from '../lib/utils';
import OrderPdf from '../components/reports/OrderPdf';
import * as pdfjsLib from 'pdfjs-dist';
// @ts-ignore
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

// Configure PDF.js worker using Vite's ?url import
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

// --- Image Optimization Helper ---
// Updated to accept 'grayscale' parameter. Default is true for backward compatibility with 'document' style.
const optimizeDocumentImage = async (file: File, grayscale: boolean = true): Promise<File> => {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.src = URL.createObjectURL(file);
        img.onload = () => {
            const maxWidth = 1200; // Max width for documents
            let width = img.width;
            let height = img.height;

            if (width > maxWidth) {
                height = Math.round((height * maxWidth) / width);
                width = maxWidth;
            }

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
                reject(new Error('Canvas context not available'));
                return;
            }

            // Draw white background (prevents transparency issues)
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);

            // Apply filters based on mode
            if (grayscale) {
                ctx.filter = 'grayscale(100%) contrast(120%)';
            } else {
                // Slight contrast boost for color documents, but no grayscale
                ctx.filter = 'contrast(105%)';
            }
            
            ctx.drawImage(img, 0, 0, width, height);
            
            canvas.toBlob((blob) => {
                if (!blob) {
                    reject(new Error('Blob creation failed'));
                    return;
                }
                const newFile = new File([blob], file.name.replace(/\.[^/.]+$/, "") + ".jpg", { type: 'image/jpeg' });
                resolve(newFile);
            }, 'image/jpeg', 0.7); // Slightly higher quality for potential color images
            
            URL.revokeObjectURL(img.src);
        };
        img.onerror = (err) => {
            URL.revokeObjectURL(img.src);
            reject(err);
        };
    });
};

const ensureLibraries = async (): Promise<void> => {
    const isLoaded = () => (window as any).jspdf && (window as any).html2canvas;
    
    if (isLoaded()) return Promise.resolve();

    return new Promise((resolve, reject) => {
        let attempts = 0;
        const interval = setInterval(() => {
            attempts++;
            if (isLoaded()) {
                clearInterval(interval);
                resolve();
            } else if (attempts > 100) { 
                clearInterval(interval);
                const script1 = document.createElement('script');
                script1.src = "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";
                script1.onload = () => {
                    const script2 = document.createElement('script');
                    script2.src = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
                    script2.onload = () => resolve();
                    document.body.appendChild(script2);
                };
                script1.onerror = reject;
                document.body.appendChild(script1);
            }
        }, 100);
    });
};

const ensureFonts = async () => {
    try {
        if (typeof FontFace !== 'undefined' && document.fonts) {
            const fontFamilies = [
                { weight: '400', url: '/fonts/Tajawal-Regular.ttf' },
                { weight: '500', url: '/fonts/Tajawal-Medium.ttf' },
                { weight: '700', url: '/fonts/Tajawal-Bold.ttf' }
            ];

            const loadPromises = fontFamilies.map(async ({ weight, url }) => {
                const fontFace = new FontFace('Tajawal', `url(${url})`, { weight, style: 'normal' });
                const loadedFace = await fontFace.load();
                document.fonts.add(loadedFace);
            });

            await Promise.allSettled(loadPromises);
        }
    } catch (e) {
        console.warn('Local FontFace load error fallback:', e);
    }
    await document.fonts.ready;
};

// Bounded in-memory cache for PDF image conversions (prevents re-downloading static/repeated images from Supabase Storage)
const PDF_IMAGE_CACHE_MAX = 80;
const pdfImageCache = new Map<string, string>();
const pdfImageInFlight = new Map<string, Promise<string>>();

const getCachedPdfImage = (key: string): string | undefined => {
    const val = pdfImageCache.get(key);
    if (val !== undefined) {
        // Refresh LRU recency
        pdfImageCache.delete(key);
        pdfImageCache.set(key, val);
    }
    return val;
};

const setCachedPdfImage = (key: string, val: string): void => {
    if (!val || !val.startsWith('data:')) return;
    if (pdfImageCache.has(key)) {
        pdfImageCache.delete(key);
    } else if (pdfImageCache.size >= PDF_IMAGE_CACHE_MAX) {
        const oldestKey = pdfImageCache.keys().next().value;
        if (oldestKey !== undefined) pdfImageCache.delete(oldestKey);
    }
    pdfImageCache.set(key, val);
};

const compressImageForPdf = async (
    url: string,
    maxWidth: number = 600,
    quality: number = 0.5,
    preserveTransparency: boolean = false
): Promise<string> => {
    if (!url) return '';

    const cacheKey = `c:${preserveTransparency ? 'png' : 'jpg'}:${maxWidth}:${quality}:${url}`;
    const cached = getCachedPdfImage(cacheKey);
    if (cached) return cached;

    const existingFlight = pdfImageInFlight.get(cacheKey);
    if (existingFlight) return existingFlight;

    const task = (async (): Promise<string> => {
        const processImage = (img: HTMLImageElement): string => {
            let width = img.naturalWidth || img.width || maxWidth;
            let height = img.naturalHeight || img.height || maxWidth;

            if (width > maxWidth) {
                height = Math.round((height * maxWidth) / width);
                width = maxWidth;
            }

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            if (!ctx) return url;

            if (preserveTransparency) {
                ctx.clearRect(0, 0, width, height);
                ctx.drawImage(img, 0, 0, width, height);
                return canvas.toDataURL('image/png');
            }

            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, width, height);
            ctx.drawImage(img, 0, 0, width, height);

            return canvas.toDataURL('image/jpeg', quality);
        };

        const blobToDataUrl = (blob: Blob): Promise<string> => {
            return new Promise((res, rej) => {
                const reader = new FileReader();
                reader.onloadend = () => res(reader.result as string);
                reader.onerror = rej;
                reader.readAsDataURL(blob);
            });
        };

        const loadFromBlob = async (blob: Blob): Promise<string> => {
            // Avoid inflating already-compact PNG/JPEG logos/stamps via lossless canvas re-encoding
            if (
                preserveTransparency &&
                (blob.type === 'image/png' || blob.type === 'image/jpeg') &&
                blob.size > 0 &&
                blob.size <= 60 * 1024
            ) {
                return await blobToDataUrl(blob);
            }

            return new Promise((res, rej) => {
                const objectUrl = URL.createObjectURL(blob);
                const img = new Image();
                img.onload = () => {
                    try {
                        res(processImage(img));
                    } finally {
                        URL.revokeObjectURL(objectUrl);
                    }
                };
                img.onerror = (err) => {
                    URL.revokeObjectURL(objectUrl);
                    rej(err);
                };
                img.src = objectUrl;
            });
        };

        try {
            if (url.startsWith('data:')) {
                const res = await fetch(url);
                const blob = await res.blob();
                const dataUrl = await loadFromBlob(blob);
                setCachedPdfImage(cacheKey, dataUrl);
                return dataUrl;
            }

            // 1. Fetch using standard browser HTTP cache (NO ?t=Date.now() cache-busting, NO no-store)
            try {
                const res = await fetch(url, { mode: 'cors', cache: 'default' });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const dataUrl = await loadFromBlob(await res.blob());
                setCachedPdfImage(cacheKey, dataUrl);
                return dataUrl;
            } catch {
                // 2. If browser cached a non-CORS <img> entry without ACAO header, revalidate once with CORS Origin
                try {
                    const res = await fetch(url, { mode: 'cors', cache: 'reload' });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const dataUrl = await loadFromBlob(await res.blob());
                    setCachedPdfImage(cacheKey, dataUrl);
                    return dataUrl;
                } catch {
                    // 3. Fallback to weserv.nl proxy (keep PNG transparency for logos/stamps, or force white bg for JPEG)
                    try {
                        const proxyUrl = preserveTransparency
                            ? `https://images.weserv.nl/?url=${encodeURIComponent(url)}&w=${maxWidth}&output=png`
                            : `https://images.weserv.nl/?url=${encodeURIComponent(url)}&w=${maxWidth}&output=jpg&bg=white&q=${Math.round(quality * 100)}`;
                        const res = await fetch(proxyUrl);
                        if (!res.ok) throw new Error(`HTTP ${res.status}`);
                        const dataUrl = await loadFromBlob(await res.blob());
                        setCachedPdfImage(cacheKey, dataUrl);
                        return dataUrl;
                    } catch {
                        // 4. All-origins fallback
                        try {
                            const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`;
                            const res = await fetch(proxyUrl);
                            if (!res.ok) throw new Error(`HTTP ${res.status}`);
                            const dataUrl = await loadFromBlob(await res.blob());
                            setCachedPdfImage(cacheKey, dataUrl);
                            return dataUrl;
                        } catch {
                            console.warn('Compression failed all methods, using original', url);
                            return url;
                        }
                    }
                }
            }
        } catch (err) {
            console.error('Compression error:', err);
            return url;
        } finally {
            pdfImageInFlight.delete(cacheKey);
        }
    })();

    pdfImageInFlight.set(cacheKey, task);
    return task;
};

const urlToBase64 = async (
    url: string,
    compress: boolean = false,
    preserveTransparency: boolean = false,
    maxWidth: number = 600,
    quality: number = 0.5
): Promise<string> => {
    if (!url) return '';
    if (compress) return await compressImageForPdf(url, maxWidth, quality, preserveTransparency);
    if (url.startsWith('data:')) return url;

    const cacheKey = `r:${url}`;
    const cached = getCachedPdfImage(cacheKey);
    if (cached) return cached;

    const existingFlight = pdfImageInFlight.get(cacheKey);
    if (existingFlight) return existingFlight;

    const FALLBACK_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

    const fetchImage = async (targetUrl: string, useCors: boolean = true, cacheMode: RequestCache = 'default'): Promise<string> => {
        const options: RequestInit = { cache: cacheMode };
        if (useCors) options.mode = 'cors';

        const response = await fetch(targetUrl, options);
        if (!response.ok) throw new Error('Network response was not ok');
        const blob = await response.blob();
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });
    };

    const task = (async (): Promise<string> => {
        try {
            // Direct attempt using browser HTTP cache (NO ?t=Date.now() cache-busting, NO no-store)
            const res = await fetchImage(url, true, 'default');
            setCachedPdfImage(cacheKey, res);
            return res;
        } catch {
            try {
                // Revalidate once with CORS Origin if browser cached a non-CORS <img> entry
                const res = await fetchImage(url, true, 'reload');
                setCachedPdfImage(cacheKey, res);
                return res;
            } catch {
                try {
                    const res = await fetchImage(`https://images.weserv.nl/?url=${encodeURIComponent(url)}`, false, 'default');
                    setCachedPdfImage(cacheKey, res);
                    return res;
                } catch {
                    try {
                        const res = await fetchImage(`https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`, false, 'default');
                        setCachedPdfImage(cacheKey, res);
                        return res;
                    } catch {
                        console.warn(`Failed to convert image: ${url}. Using fallback.`);
                        return FALLBACK_IMAGE;
                    }
                }
            }
        } finally {
            pdfImageInFlight.delete(cacheKey);
        }
    })();

    pdfImageInFlight.set(cacheKey, task);
    return task;
};

const formatArabicDateTime = (date: Date) => {
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    const days = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    const dayName = days[date.getDay()];
    let hours = date.getHours();
    const minutes = date.getMinutes().toString().padStart(2, '0');
    const ampm = hours >= 12 ? 'م' : 'ص';
    hours = hours % 12 || 12;
    return `${year}/${month}/${day} يوم ${dayName} الساعة ${hours}:${minutes} ${ampm}`;
};

const PrintReport: React.FC = () => {
    const { 
        selectedRequestId, requests, searchedRequests, lastUpdatedRequest, clients, cars, carMakes, 
        carModels, inspectionTypes, setPage, predefinedFindings, 
        customFindingCategories, settings, addNotification, goBack,
        fetchAndUpdateSingleRequest, updateRequest, uploadImage, deleteImage, authUser, technicians, employees, sendWhatsAppMessage,
        showConfirmModal, createActivityLog, whatsappApiStatus
    } = useAppContext();

    const reportRef = useRef<HTMLDivElement>(null);
    const [directRequest, setDirectRequest] = useState<InspectionRequest | null>(null);
    const [directClient, setDirectClient] = useState<Client | null>(null);
    const [directCar, setDirectCar] = useState<Car | null>(null);
    const storeRequest = requests.find(r => r.id === selectedRequestId) || searchedRequests?.find(r => r.id === selectedRequestId);

    const lastFullSyncUpdatedAtRef = useRef<string | null>(null);
    const fallbackFetchTimerRef = useRef<number | null>(null);
    const lastVisibilityFetchAtRef = useRef<number>(0);

    const syncClientAndCarForRequest = useCallback(async (fullReq: InspectionRequest, isActiveCheck?: () => boolean) => {
        if (fullReq.client_id) {
            const localClient = clients.find(c => c.id === fullReq.client_id);
            if (localClient) {
                setDirectClient(localClient);
            } else {
                const { data: cData } = await supabase.from('clients').select('*').eq('id', fullReq.client_id).maybeSingle();
                if ((!isActiveCheck || isActiveCheck()) && cData) setDirectClient(cData as Client);
            }
        }
        if (fullReq.car_id) {
            const localCar = cars.find(c => c.id === fullReq.car_id);
            if (localCar) {
                setDirectCar(localCar);
            } else {
                const { data: carData } = await supabase.from('cars').select('*').eq('id', fullReq.car_id).maybeSingle();
                if ((!isActiveCheck || isActiveCheck()) && carData) setDirectCar(carData as Car);
            }
        }
    }, [clients, cars]);

    const applyIncomingRequestPatch = useCallback((incoming: Partial<InspectionRequest> & { id: string }, isFullRow: boolean) => {
        let parsedAssignments = incoming.technician_assignments as any;
        if (typeof parsedAssignments === 'string') {
            try { parsedAssignments = JSON.parse(parsedAssignments); } catch (e) {}
        }

        if (isFullRow && incoming.updated_at) {
            lastFullSyncUpdatedAtRef.current = incoming.updated_at;
            if (fallbackFetchTimerRef.current) {
                clearTimeout(fallbackFetchTimerRef.current);
                fallbackFetchTimerRef.current = null;
            }
        }

        setDirectRequest(prev => {
            if (!prev) return { ...incoming, ...(parsedAssignments !== undefined ? { technician_assignments: parsedAssignments } : {}) } as InspectionRequest;
            return {
                ...prev,
                ...incoming,
                category_notes: incoming.category_notes !== undefined ? incoming.category_notes : prev.category_notes,
                general_notes: incoming.general_notes !== undefined ? incoming.general_notes : prev.general_notes,
                structured_findings: incoming.structured_findings !== undefined ? incoming.structured_findings : prev.structured_findings,
                attached_files: incoming.attached_files !== undefined ? incoming.attached_files : prev.attached_files,
                technician_assignments: parsedAssignments !== undefined ? parsedAssignments : prev.technician_assignments,
                report_stamps: incoming.report_stamps !== undefined ? incoming.report_stamps : prev.report_stamps,
                activity_log: incoming.activity_log !== undefined ? incoming.activity_log : prev.activity_log,
                inspection_data: incoming.inspection_data !== undefined ? incoming.inspection_data : prev.inspection_data,
            } as InspectionRequest;
        });
    }, []);

    const fetchFreshPrintRequest = useCallback(async (isActiveCheck?: () => boolean) => {
        if (!selectedRequestId) return;
        try {
            const { data, error } = await supabase
                .from('inspection_requests')
                .select('*')
                .eq('id', selectedRequestId)
                .maybeSingle();

            if (isActiveCheck && !isActiveCheck()) return;
            if (data && !error) {
                const fullReq = data as InspectionRequest;
                applyIncomingRequestPatch(fullReq, true);
                setIsDataReady(true);
                await syncClientAndCarForRequest(fullReq, isActiveCheck);
            }
        } catch (err) {
            console.warn('PrintReport fresh fetch warning:', err);
        }
    }, [selectedRequestId, applyIncomingRequestPatch, syncClientAndCarForRequest]);

    // Sync updates from storeRequest whenever AppContext updates via Realtime
    useEffect(() => {
        if (!storeRequest) return;
        const hasFullContent = storeRequest.category_notes !== undefined && storeRequest.general_notes !== undefined;
        applyIncomingRequestPatch(storeRequest, hasFullContent);
    }, [storeRequest, applyIncomingRequestPatch]);

    // Also sync from lastUpdatedRequest (covers requests opened from Archive/Search or standalone print tab)
    useEffect(() => {
        if (!lastUpdatedRequest || !selectedRequestId || lastUpdatedRequest.id !== selectedRequestId) return;
        const hasFullContent = lastUpdatedRequest.general_notes !== undefined || lastUpdatedRequest.category_notes !== undefined;
        applyIncomingRequestPatch(lastUpdatedRequest, hasFullContent);

        if (hasFullContent) {
            syncClientAndCarForRequest(lastUpdatedRequest);
        } else if (lastUpdatedRequest.updated_at !== lastFullSyncUpdatedAtRef.current) {
            if (fallbackFetchTimerRef.current) clearTimeout(fallbackFetchTimerRef.current);
            fallbackFetchTimerRef.current = window.setTimeout(() => {
                fallbackFetchTimerRef.current = null;
                fetchFreshPrintRequest();
            }, 500);
        }
    }, [lastUpdatedRequest, selectedRequestId, applyIncomingRequestPatch, syncClientAndCarForRequest, fetchFreshPrintRequest]);

    // Dedicated fortified real-time Supabase postgres_changes channel (with JWT auth + auto-reconnect)
    useEffect(() => {
        if (!selectedRequestId) return;

        let isDisposed = false;
        let channel: any = null;
        let reconnectTimer: number | null = null;

        const setupChannel = async () => {
            if (isDisposed) return;

            try {
                const { data: { session } } = await supabase.auth.getSession();
                if (session?.access_token) {
                    await supabase.realtime.setAuth(session.access_token);
                }
            } catch (e) {
                console.warn('PrintReport realtime setAuth warning:', e);
            }
            if (isDisposed) return;

            if (channel) {
                try { await supabase.removeChannel(channel); } catch {}
                channel = null;
            }

            channel = supabase.channel(`print_report_realtime_${selectedRequestId}`)
                .on(
                    'postgres_changes',
                    {
                        event: 'UPDATE',
                        schema: 'public',
                        table: 'inspection_requests',
                        filter: `id=eq.${selectedRequestId}`
                    },
                    (payload) => {
                        if (isDisposed) return;
                        const updated = payload.new as InspectionRequest;
                        if (updated && updated.id === selectedRequestId) {
                            applyIncomingRequestPatch(updated, true);
                            syncClientAndCarForRequest(updated, () => !isDisposed);
                        }
                    }
                )
                .subscribe((status) => {
                    if (isDisposed) return;
                    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                        console.warn(`PrintReport realtime channel ${selectedRequestId} status: ${status}`);
                        if (!reconnectTimer && !isDisposed) {
                            reconnectTimer = window.setTimeout(async () => {
                                reconnectTimer = null;
                                if (isDisposed) return;
                                await setupChannel();
                                if (!isDisposed) {
                                    await fetchFreshPrintRequest(() => !isDisposed);
                                }
                            }, 3000);
                        }
                    }
                });
        };

        setupChannel();

        return () => {
            isDisposed = true;
            if (reconnectTimer) clearTimeout(reconnectTimer);
            if (fallbackFetchTimerRef.current) {
                clearTimeout(fallbackFetchTimerRef.current);
                fallbackFetchTimerRef.current = null;
            }
            if (channel) {
                supabase.removeChannel(channel);
            }
        };
    }, [selectedRequestId, applyIncomingRequestPatch, syncClientAndCarForRequest, fetchFreshPrintRequest]);

    // Sync immediately when returning to the Print Preview tab/window after background idle
    useEffect(() => {
        if (!selectedRequestId) return;
        let isDisposed = false;

        const handleFocusOrVisible = () => {
            if (document.visibilityState === 'hidden') return;
            const now = Date.now();
            if (now - lastVisibilityFetchAtRef.current < 8000) return;
            lastVisibilityFetchAtRef.current = now;
            fetchFreshPrintRequest(() => !isDisposed);
        };

        document.addEventListener('visibilitychange', handleFocusOrVisible);
        window.addEventListener('focus', handleFocusOrVisible);
        return () => {
            isDisposed = true;
            document.removeEventListener('visibilitychange', handleFocusOrVisible);
            window.removeEventListener('focus', handleFocusOrVisible);
        };
    }, [selectedRequestId, fetchFreshPrintRequest]);

    const originalRequest = directRequest || storeRequest;

    useEffect(() => {
        setDirectRequest(null);
        setDirectClient(null);
        setDirectCar(null);
        setIsOldReportStampCollapsed(false);
        lastFullSyncUpdatedAtRef.current = null;
    }, [selectedRequestId]);
    
    // Translation State
    const [translatedRequest, setTranslatedRequest] = useState<InspectionRequest | null>(null);
    const [translatedSettings, setTranslatedSettings] = useState<ReportSettings | null>(null);
    const [translatedCategories, setTranslatedCategories] = useState<CustomFindingCategory[] | null>(null);
    const [reportDirection, setReportDirection] = useState<'rtl' | 'ltr'>('rtl');
    const [translationInfo, setTranslationInfo] = useState<{ mode: 'bilingual' | 'full'; langName: string; langCode: string } | null>(null);
    const [isTranslationModalOpen, setIsTranslationModalOpen] = useState(false);
    const [isAiModalOpen, setIsAiModalOpen] = useState(false);

    // Paper Archive State
    const [isPaperModalOpen, setIsPaperModalOpen] = useState(false);
    const [previewImage, setPreviewImage] = useState<string | null>(null);
    const [isUploading, setIsUploading] = useState(false);
    const [isScannerOpen, setIsScannerOpen] = useState(false);
    const [scannerFile, setScannerFile] = useState<File | null>(null);
    const [activeArchiveTab, setActiveArchiveTab] = useState<'all' | 'public' | 'internal'>('all');

    // New state for source choice logic
    const [isCameraOpen, setIsCameraOpen] = useState(false);
    const [isSourceChoiceModalOpen, setIsSourceChoiceModalOpen] = useState(false);
    const [currentUploadType, setCurrentUploadType] = useState<'manual_paper' | 'internal_draft'>('manual_paper');
    const [isExtractingPdf, setIsExtractingPdf] = useState(false);
    const [isProcessingFiles, setIsProcessingFiles] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const pdfInputRef = useRef<HTMLInputElement>(null);

    // Delete Confirmation Modal State
    const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
    const [deleteTargetFile, setDeleteTargetFile] = useState<{ data: string, type: string } | null>(null);
    const [deletePassword, setDeletePassword] = useState('');
    const [deleteError, setDeleteError] = useState('');

    const [isTechnicianModalOpen, setIsTechnicianModalOpen] = useState(false);

    const [isDataReady, setIsDataReady] = useState(false);
    const [isGenerating, setIsGenerating] = useState(false);
    const [isSendingWhatsApp, setIsSendingWhatsApp] = useState(false);
    const [isWhatsAppRecipientModalOpen, setIsWhatsAppRecipientModalOpen] = useState(false);
    const [loadingState, setLoadingState] = useState('');
    const [previewScale, setPreviewScale] = useState(1);
    const [uploadStats, setUploadStats] = useState<{ original: string; compressed: string; savings: number } | null>(null);
    const [isLoadingDetails, setIsLoadingDetails] = useState(false);
    const [isExtraMenuOpen, setIsExtraMenuOpen] = useState(false);
    const [isOldReportStampCollapsed, setIsOldReportStampCollapsed] = useState(false);
    
    // Check if coming from print button to hide back button
    const searchParams = new URLSearchParams(window.location.search);
    const fromPrint = searchParams.get('from') === 'print';

    // Prevent back navigation if fromPrint is true
    useEffect(() => {
        if (fromPrint) {
            window.history.pushState(null, '', window.location.href);
            const handlePopState = () => {
                window.history.pushState(null, '', window.location.href);
                addNotification({ 
                    title: 'تنبيه', 
                    message: 'يرجى إغلاق هذه الصفحة بدلاً من الرجوع.', 
                    type: 'info' 
                });
            };
            window.addEventListener('popstate', handlePopState);
            return () => window.removeEventListener('popstate', handlePopState);
        }
    }, [fromPrint, addNotification]);

    // Prevent page closure during WhatsApp sending
    useEffect(() => {
        const handleBeforeUnload = (e: BeforeUnloadEvent) => {
            if (isSendingWhatsApp) {
                e.preventDefault();
                e.returnValue = '';
            }
        };
        window.addEventListener('beforeunload', handleBeforeUnload);
        return () => window.removeEventListener('beforeunload', handleBeforeUnload);
    }, [isSendingWhatsApp]);

    // Effective Data (Original OR Translated)
    const request = translatedRequest || originalRequest;
    
    const sentCount = useMemo(() => {
        if (!originalRequest?.general_notes) return 0;
        return originalRequest.general_notes.filter(n => n.text && (n.text.includes("__REPORT_READY_NOTIF_SENT__") || n.text.includes("إشعار جاهزية التقرير للعميل"))).length;
    }, [originalRequest?.general_notes]);

    const reportSettings = translatedSettings || settings.reportSettings;
    const effectiveCategories = translatedCategories || customFindingCategories;

    const isHandwritten = useMemo(() => {
        return originalRequest?.general_notes?.some(n => n.text === '__HANDWRITTEN_REPORT_TRUE__') || false;
    }, [originalRequest]);

    const oldReportInfo = useMemo(() => {
        const createdAtStr = originalRequest?.created_at;
        if (!createdAtStr) return null;
        const createdDate = new Date(createdAtStr);
        if (isNaN(createdDate.getTime())) return null;

        const now = new Date();
        const diffMs = now.getTime() - createdDate.getTime();
        const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
        if (diffDays < 30) return null;

        const formattedDate = `${createdDate.getFullYear()}/${String(createdDate.getMonth() + 1).padStart(2, '0')}/${String(createdDate.getDate()).padStart(2, '0')}`;

        const years = Math.floor(diffDays / 365);
        const remainingAfterYears = diffDays % 365;
        const months = Math.floor(remainingAfterYears / 30);
        const days = remainingAfterYears % 30;

        const parts: string[] = [];
        if (years > 0) parts.push(years === 1 ? 'سنة' : years === 2 ? 'سنتين' : years <= 10 ? `${years} سنوات` : `${years} سنة`);
        if (months > 0) parts.push(months === 1 ? 'شهر' : months === 2 ? 'شهرين' : months <= 10 ? `${months} أشهر` : `${months} شهراً`);
        if (years === 0 && days > 0) parts.push(days === 1 ? 'يوم' : days === 2 ? 'يومين' : days <= 10 ? `${days} أيام` : `${days} يوماً`);

        const ageText = parts.length > 0 ? `منذ ${parts.join(' و ')}` : `منذ ${diffDays} يوماً`;
        const isSevere = diffDays >= 90;

        return {
            diffDays,
            formattedDate,
            ageText,
            isSevere,
        };
    }, [originalRequest?.created_at]);

    const isReportEmpty = useMemo(() => {
        if (!request) return true;
        const hasFindings = Array.isArray(request.structured_findings) && request.structured_findings.length > 0;
        const filteredGeneralNotes = (Array.isArray(request.general_notes) ? request.general_notes : []).filter(n => n && n.text !== '__HANDWRITTEN_REPORT_TRUE__' && !n.text?.includes('__REPORT_READY_NOTIF_SENT__') && !n.text?.includes('إشعار جاهزية التقرير للعميل') && (n.text || n.image));
        const hasGeneralNotes = filteredGeneralNotes.length > 0;
        
        let hasCategoryNotes = false;
        if (request.category_notes && typeof request.category_notes === 'object' && !Array.isArray(request.category_notes)) {
            hasCategoryNotes = Object.values(request.category_notes).some(notes => Array.isArray(notes) && notes.length > 0);
        }
        
        return !hasFindings && !hasGeneralNotes && !hasCategoryNotes;
    }, [request]);

    const paperImages = useMemo(() => {
        return originalRequest?.attached_files?.filter(f => f.type === 'manual_paper' || f.type === 'internal_draft') || [];
    }, [originalRequest]);

    const publicImages = useMemo(() => paperImages.filter(f => f.type !== 'internal_draft'), [paperImages]);
    const internalImages = useMemo(() => paperImages.filter(f => f.type === 'internal_draft'), [paperImages]);
    
    const displayedImages = useMemo(() => {
        if (activeArchiveTab === 'all') return paperImages;
        if (activeArchiveTab === 'public') return publicImages;
        return internalImages;
    }, [activeArchiveTab, paperImages, publicImages, internalImages]);

    useEffect(() => {
        if (!selectedRequestId) {
            setIsDataReady(false);
            return;
        }

        let isMounted = true;

        const loadData = async () => {
            try {
                // Check if store already has a fully-loaded request with details
                const storeReq = requests.find(r => r.id === selectedRequestId) || searchedRequests?.find(r => r.id === selectedRequestId);
                if (storeReq && typeof storeReq.category_notes !== 'undefined' && typeof storeReq.general_notes !== 'undefined') {
                    if (isMounted) {
                        setDirectRequest(storeReq);
                        setIsDataReady(true);
                    }
                }

                // Fetch authoritative full request directly from DB once
                const { data, error } = await supabase
                    .from('inspection_requests')
                    .select('*')
                    .eq('id', selectedRequestId)
                    .maybeSingle();

                if (!isMounted) return;

                if (data && !error) {
                    const fullReq = data as InspectionRequest;
                    applyIncomingRequestPatch(fullReq, true);
                    setIsDataReady(true);
                    await syncClientAndCarForRequest(fullReq, () => isMounted);
                } else {
                    setIsDataReady(true); // Don't hang forever
                }
            } catch (err) {
                console.error("Error loading single request in PrintReport:", err);
                if (isMounted) setIsDataReady(true);
            }
        };

        loadData();

        return () => {
            isMounted = false;
        };
    }, [selectedRequestId]);

    useEffect(() => {
        const handleResize = () => {
            const screenWidth = window.innerWidth;
            const a4WidthPx = 794; 
            const padding = 32; 
            const availableWidth = screenWidth - padding;
            if (availableWidth < a4WidthPx) {
                setPreviewScale(availableWidth / a4WidthPx);
            } else {
                setPreviewScale(1);
            }
        };
        window.addEventListener('resize', handleResize);
        handleResize(); 
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // --- Upload Handlers ---
    const handleUploadClick = (type: 'manual_paper' | 'internal_draft') => {
        setCurrentUploadType(type);
        setIsSourceChoiceModalOpen(true);
    };

    const processFiles = async (files: File[], type: string, source: 'image' | 'pdf' = 'image') => {
        if (!originalRequest) return;
        setIsProcessingFiles(true);
        setIsUploading(true);
        setUploadStats(null);
        let totalOriginalSize = 0;
        let totalOptimizedSize = 0;

        try {
            const newAttachments = [];
            for (let i = 0; i < files.length; i++) {
                const file = files[i];
                totalOriginalSize += file.size;

                let optimizedFile = file;
                
                // Don't optimize already scanned files, but optimize direct uploads
                if (!file.name.startsWith('scanned_')) {
                     // Pass true for grayscale only if internal draft
                     const shouldGrayscale = type === 'internal_draft';
                     optimizedFile = await optimizeDocumentImage(file, shouldGrayscale);
                }

                totalOptimizedSize += optimizedFile.size;

                let folder = 'drafts';
                let prefix = 'Draft';

                if (source === 'pdf') {
                    folder = 'pdf_extracts';
                    prefix = 'PDF-Extract';
                } else if (type === 'manual_paper') {
                    folder = 'colored_attachments';
                    prefix = 'Colored';
                } else if (type === 'internal_draft') {
                    folder = 'drafts';
                    prefix = 'Draft';
                }

                const timestamp = Date.now();
                const customFileName = `Req-${originalRequest.request_number}_${prefix}_${timestamp}_${i+1}`;
                const publicUrl = await uploadImage(optimizedFile, 'attached_files', folder, customFileName); 
                
                newAttachments.push({
                    name: customFileName + '.jpg',
                    type: type,
                    data: publicUrl
                });
            }

            const existingFiles = originalRequest.attached_files || [];
            const updatedFiles = [...existingFiles, ...newAttachments];
            
            await updateRequest({
                id: originalRequest.id,
                attached_files: updatedFiles
            });

            const savings = totalOriginalSize > 0 ? Math.round(((totalOriginalSize - totalOptimizedSize) / totalOriginalSize) * 100) : 0;
            
            setUploadStats({
                original: (totalOriginalSize / 1024 / 1024).toFixed(2) + ' MB',
                compressed: (totalOptimizedSize / 1024 / 1024).toFixed(2) + ' MB',
                savings: savings
            });
            
            const msg = type === 'internal_draft' ? 'تم حفظ المسودة الداخلية.' : 'تمت الأرشفة بنجاح.';
            addNotification({ title: 'تم الحفظ', message: msg, type: 'success' });
            
            // Switch tab to show the new files
            if (activeArchiveTab !== 'all') {
                if (type === 'internal_draft') setActiveArchiveTab('internal');
                else setActiveArchiveTab('public');
            }

        } catch (error: any) {
            console.error(error);
            addNotification({ title: 'خطأ', message: `فشل رفع الصور: ${error.message}`, type: 'error' });
        } finally {
            setIsUploading(false);
            setIsProcessingFiles(false);
        }
    };
    
    const extractPdfPages = async (file: File): Promise<File[]> => {
        try {
            const arrayBuffer = await file.arrayBuffer();
            const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
            const numPages = pdf.numPages;
            const extractedFiles: File[] = [];

            for (let i = 1; i <= numPages; i++) {
                const page = await pdf.getPage(i);
                // Scale 4.0 provides very high resolution (approx 288 DPI), ensuring crisp text
                const viewport = page.getViewport({ scale: 4.0 });
                
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                if (!ctx) throw new Error('Canvas context not available');

                canvas.height = viewport.height;
                canvas.width = viewport.width;

                const renderContext = {
                    canvasContext: ctx,
                    viewport: viewport,
                    canvas: canvas
                };

                await page.render(renderContext).promise;

                const blob = await new Promise<Blob | null>((resolve) => {
                    // Compress to JPEG with 0.8 quality for crisp text without huge file size
                    canvas.toBlob(resolve, 'image/jpeg', 0.8);
                });

                if (blob) {
                    // Start filename with 'scanned_' to bypass secondary downscaling in optimizeDocumentImage
                    const fileName = `scanned_${file.name.replace(/\.[^/.]+$/, "")}_page_${i}.jpg`;
                    extractedFiles.push(new File([blob], fileName, { type: 'image/jpeg' }));
                }
            }
            return extractedFiles;
        } catch (error) {
            console.error("Error extracting PDF pages:", error);
            throw error;
        }
    };

    const handleFiles = async (files: File[], uploadType: 'manual_paper' | 'internal_draft' = 'manual_paper') => {
        if (!originalRequest) return;
        setIsProcessingFiles(true);
        
        // Check if there's a PDF file
        const pdfFiles = files.filter(f => f.type === 'application/pdf');
        const imageFiles = files.filter(f => f.type.startsWith('image/'));

        if (pdfFiles.length > 0) {
            setIsExtractingPdf(true);
            try {
                let allExtractedImages: File[] = [...imageFiles];
                for (const pdfFile of pdfFiles) {
                    const extracted = await extractPdfPages(pdfFile);
                    allExtractedImages = [...allExtractedImages, ...extracted];
                }
                
                if (allExtractedImages.length > 0) {
                    await processFiles(allExtractedImages, uploadType, 'pdf');
                }
            } catch (error) {
                addNotification({ title: 'خطأ', message: 'حدث خطأ أثناء استخراج صفحات PDF.', type: 'error' });
                setIsProcessingFiles(false);
            } finally {
                setIsExtractingPdf(false);
            }
            return;
        }

        // Single image goes to scanner to allow cropping/adjusting
        if (imageFiles.length === 1) {
             setScannerFile(imageFiles[0]);
             setIsScannerOpen(true);
             setCurrentUploadType(uploadType);
             setIsProcessingFiles(false); // Reset here as it's waiting for user action in scanner
             return;
        }

        // Multiple files processed directly
        if (imageFiles.length > 0) {
            await processFiles(imageFiles, uploadType);
        } else {
            setIsProcessingFiles(false);
        }
    };

    const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
        if (!e.target.files || !originalRequest) return;
        const files: File[] = Array.from(e.target.files);
        await handleFiles(files, currentUploadType);
        e.target.value = ''; // Reset input
    };

    const handleCameraCapture = (file: File) => {
        setScannerFile(file);
        setIsScannerOpen(true);
    };

    const handleScannerConfirm = (processedFile: File) => {
        setIsScannerOpen(false);
        setScannerFile(null);
        processFiles([processedFile], currentUploadType);
    };

    const initiateDelete = (file: { data: string, type: string }) => {
        setDeleteTargetFile(file);
        setDeletePassword('');
        setDeleteError('');
        setIsDeleteModalOpen(true);
    };

    const confirmDelete = async () => {
        if (!originalRequest || !deleteTargetFile) return;

        if (deleteTargetFile.type === 'internal_draft') {
            if (deletePassword !== originalRequest.request_number.toString()) {
                setDeleteError('كلمة المرور غير صحيحة.');
                return;
            }
        }

        try {
            await deleteImage(deleteTargetFile.data);
            const updatedFiles = (originalRequest.attached_files || []).filter(f => f.data !== deleteTargetFile.data);
            await updateRequest({
                id: originalRequest.id,
                attached_files: updatedFiles
            });
             addNotification({ title: 'تم الحذف', message: 'تم حذف الصفحة.', type: 'info' });
             setIsDeleteModalOpen(false);
             setDeleteTargetFile(null);
        } catch (error) {
             addNotification({ title: 'خطأ', message: 'فشل الحذف.', type: 'error' });
        }
    };


    const rawClient = directClient || (request ? clients.find(c => c.id === request.client_id) : undefined) || (request?.client_id ? {
        id: request.client_id,
        name: 'العميل',
        phone: '',
        created_at: ''
    } as Client : undefined);

    const client = useMemo(() => {
        if (!rawClient) return undefined;
        const resolvedName = resolveRequestClientName(request, rawClient);
        return {
            ...rawClient,
            name: resolvedName || rawClient.name
        };
    }, [rawClient, request]);

    const car = directCar || (request ? cars.find(c => c.id === request.car_id) : undefined) || (request?.car_snapshot ? {
        id: request.car_id || 'fallback_car',
        make_id: '',
        model_id: '',
        year: request.car_snapshot.year || 0,
        plate_number: null,
        plate_number_en: null,
        vin: null
    } as Car : undefined);

    const carModel = car ? carModels.find(m => m.id === car.model_id) : (request?.car_snapshot ? {
        id: '',
        make_id: '',
        name_ar: request.car_snapshot.model_ar || '',
        name_en: request.car_snapshot.model_en || request.car_snapshot.model_ar || ''
    } as CarModel : undefined);

    const carMake = car ? carMakes.find(m => m.id === car.make_id) : (request?.car_snapshot ? {
        id: '',
        name_ar: request.car_snapshot.make_ar || '',
        name_en: request.car_snapshot.make_en || request.car_snapshot.make_ar || ''
    } as CarMake : undefined);

    const safeCategories = Array.isArray(customFindingCategories) ? customFindingCategories : [];
    const foundInspectionType = request ? inspectionTypes.find(i => i.id === request.inspection_type_id) : undefined;
    const inspectionType: InspectionType = foundInspectionType ? {
        ...foundInspectionType,
        finding_category_ids: Array.isArray(foundInspectionType.finding_category_ids)
            ? foundInspectionType.finding_category_ids
            : safeCategories.map(c => c.id)
    } : {
        id: request?.inspection_type_id || 'unknown',
        name: 'فحص فني',
        price: request?.price || 0,
        finding_category_ids: safeCategories.map(c => c.id)
    };

    const handlePrint = () => {
        window.print();
    };

    const handleCompleteRequest = async () => {
        if (!originalRequest || isSendingWhatsApp) return;

        showConfirmModal({
            title: 'إكمال الطلب',
            message: 'هل أنت متأكد من تحديد هذا الطلب كمكتمل؟ لن يتمكن الفنيون من التعديل عليه بعد ذلك.',
            onConfirm: async () => {
                try {
                    setIsSendingWhatsApp(true); // Reuse this to disable other buttons during operation
                    const newLog = createActivityLog('تغيير حالة الطلب', 'تم تحديد الطلب كمكتمل من صفحة المعاينة');
                    const newLogArray = newLog ? [newLog, ...(originalRequest.activity_log || [])] : (originalRequest.activity_log || []);
                    
                    await updateRequest({
                        id: originalRequest.id,
                        status: RequestStatus.COMPLETE,
                        activity_log: newLogArray,
                        updated_at: new Date().toISOString()
                    });
                    
                    addNotification({ title: 'نجاح', message: 'تم تحديد الطلب كمكتمل بنجاح.', type: 'success' });
                    
                    window.sessionStorage.setItem('skipScrollRestoration', 'true');
                    window.sessionStorage.setItem('requests_date_filter', '"today"');
                    window.sessionStorage.setItem('requests_status_filter', '"الكل"');
                    window.sessionStorage.setItem('requests_payment_filter', '"الكل"');
                    window.sessionStorage.setItem('requests_employee_filter', '"الكل"');
                    
                    setPage('requests');
                    window.scrollTo(0, 0); // Reset scroll position to top
                } catch (error) {
                    console.error('Completion error:', error);
                    addNotification({ title: 'خطأ', message: 'فشل إكمال الطلب.', type: 'error' });
                } finally {
                    setIsSendingWhatsApp(false);
                }
            }
        });
    };

    const handleSaveAiAnalysis = async (analysis: string) => {
        if (!originalRequest) return;
        await updateRequest({
            id: originalRequest.id,
            ai_analysis: analysis
        });
    };

    const handleTranslateComplete = (
        newRequest: InspectionRequest, 
        newSettings: ReportSettings, 
        direction: 'rtl' | 'ltr', 
        newCategories: CustomFindingCategory[],
        meta?: { mode: 'bilingual' | 'full'; langName: string; langCode: string }
    ) => {
        setTranslatedRequest(newRequest);
        setTranslatedSettings(newSettings);
        setReportDirection(direction);
        setTranslatedCategories(newCategories);
        if (meta) {
            setTranslationInfo(meta);
        }
    };

    const handleClearTranslation = () => {
        setTranslatedRequest(null);
        setTranslatedSettings(null);
        setTranslatedCategories(null);
        setReportDirection('rtl');
        setTranslationInfo(null);
        addNotification({ title: 'تم', message: 'تمت العودة للتقرير الأصلي.', type: 'info' });
    };

    const generatePdfInstance = async () => {
        if (!reportRef.current) return null;
        
        setIsGenerating(true);
        setLoadingState('جاري التحضير...');

        try {
            await ensureLibraries();
            setLoadingState('جاري تحميل الخطوط...');
            await ensureFonts();

            if (isHandwritten) {
                if (paperImages.length === 0) {
                    addNotification({ title: 'خطأ', message: 'يرجى رفع صور أو صفحات التقرير اليدوي أولاً من قسم المرفقات.', type: 'error' });
                    return null;
                }

                setLoadingState('جاري إنشاء ملف PDF للتقرير اليدوي...');
                const { jsPDF } = (window as any).jspdf;
                const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: 'a4' });

                for (let i = 0; i < paperImages.length; i++) {
                    const file = paperImages[i];
                    try {
                        setLoadingState(`جاري ضغط ومعالجة صفحة المسودة (${i + 1} من ${paperImages.length})...`);
                        const imgBase64 = await urlToBase64(file.data, true);

                        if (i > 0) {
                            pdf.addPage([210, 297], 'p');
                        }

                        const imgProps = pdf.getImageProperties(imgBase64);
                        const pdfPageWidth = 210;
                        const pdfPageHeight = 297;

                        const widthRatio = pdfPageWidth / imgProps.width;
                        const heightRatio = pdfPageHeight / imgProps.height;
                        const ratio = Math.min(widthRatio, heightRatio);

                        const finalW = imgProps.width * ratio;
                        const finalH = imgProps.height * ratio;

                        const x = (pdfPageWidth - finalW) / 2;
                        const y = (pdfPageHeight - finalH) / 2;

                        pdf.addImage(imgBase64, 'JPEG', x, y, finalW, finalH, undefined, 'FAST');
                    } catch (err) {
                        console.error('Handwritten single page insertion failed:', err);
                    }
                }
                return pdf;
            }

            setLoadingState('جاري معالجة الصور...');

            const originalElement = reportRef.current;
            const clone = originalElement.cloneNode(true) as HTMLElement;
            
            const MAIN_CARD = { minHeight: '200px', margin: '8px 0', padding: '6px', bgColor: '#ffffff', borderColor: '#e2e8f0', borderRadius: '8px' };
            const IMAGE_CONFIG = { height: '130px', marginBottom: '4px' };

            const coloredSpans = clone.querySelectorAll('.highlighted-note');
            coloredSpans.forEach((span) => {
                const originalText = span.innerHTML;
                span.innerHTML = `<span class="inner-text-mover">${originalText}</span>`;
            });

            clone.style.width = '794px'; 
            clone.style.minHeight = '1123px';
            clone.style.position = 'fixed';
            clone.style.left = '0';
            clone.style.top = '0';
            clone.style.zIndex = '-9999';
            clone.style.background = '#ffffff';
            clone.style.overflow = 'visible';
            clone.style.direction = reportDirection;
            clone.style.textAlign = reportDirection === 'rtl' ? 'right' : 'left';
            
            const style = document.createElement('style');
            style.innerHTML = `
                .print-clone * { box-sizing: border-box !important; font-family: 'Tajawal', sans-serif !important; }
                .print-clone .finding-item { position: relative !important; display: flex !important; flex-direction: column !important; align-items: center !important; justify-content: flex-start !important; min-height: ${MAIN_CARD.minHeight} !important; height: auto !important; margin: ${MAIN_CARD.margin} !important; padding: ${MAIN_CARD.padding} !important; border: 1px solid ${MAIN_CARD.borderColor} !important; background: ${MAIN_CARD.bgColor} !important; border-radius: ${MAIN_CARD.borderRadius} !important; box-shadow: none !important; page-break-inside: avoid !important; }
                .print-clone .finding-img-container { order: 1 !important; position: relative !important; display: flex !important; align-items: center !important; justify-content: center !important; width: 100% !important; height: ${IMAGE_CONFIG.height} !important; background: transparent !important; margin-bottom: ${IMAGE_CONFIG.marginBottom} !important; overflow: hidden !important; }
                .print-clone .finding-img-container img { width: auto !important; height: auto !important; max-width: 100% !important; max-height: 100% !important; object-fit: contain !important; }
                .print-clone .finding-text-wrapper { order: 2 !important; position: static !important; display: flex !important; flex-direction: column !important; align-items: center !important; justify-content: center !important; width: 98% !important; background-color: transparent !important; border: none !important; padding: 0 !important; min-height: 50px !important; overflow: visible !important; }
                .print-clone .finding-text-wrapper h4 { position: relative !important; z-index: 10 !important; background-color: #ffffff !important; border: 1px solid #cbd5e1 !important; border-radius: 12px !important; padding: 2px 10px !important; box-shadow: 0 2px 3px rgba(0,0,0,0.05) !important; margin: 0 !important; margin-bottom: -12px !important; top: -3mm !important; font-size: 10px !important; color: #1e293b !important; font-weight: bold !important; text-align: center !important; width: 95% !important; white-space: normal !important; line-height: 1.3 !important; min-height: 18px !important; }
                .print-clone .finding-text-wrapper p { position: relative !important; z-index: 5 !important; background-color: #f8fafc !important; border: 1px solid #e2e8f0 !important; border-radius: 6px !important; padding: 14px 8px 4px 8px !important; margin: 0 !important; width: 100% !important; text-align: center !important; font-size: 11px !important; font-weight: bold !important; color: #334155 !important; white-space: normal !important; line-height: 1.4 !important; }
                .print-clone .finding-content { display: contents !important; }
                .print-clone .info-block { top: 2px !important; position: relative !important; }
                .print-clone .finding-category h3 { top: -4px !important; position: relative !important; }
                .print-clone .highlighted-note { position: relative !important; display: inline-block !important; top: -1px !important; padding: 0 4px !important; line-height: 1.4 !important; }
                .print-clone img { object-fit: contain !important; }
                .print-clone .target-logo { height: 90px !important; width: auto !important; }
                .print-clone .target-car-logo img { height: 60px !important; width: auto !important; }
                .print-clone .flex-row-reverse { flex-direction: ${reportDirection === 'rtl' ? 'row-reverse' : 'row'} !important; }
                .print-clone .image-note-card { border-width: 1.5px !important; border-color: #cbd5e1 !important; }
                .print-clone .image-note-category { font-size: 11px !important; font-weight: 800 !important; margin-bottom: 2px !important; font-family: 'Tajawal', sans-serif !important; }
                .print-clone .image-note-text { font-size: 12px !important; line-height: 1.4 !important; font-weight: 500 !important; color: #000000 !important; font-family: 'Tajawal', sans-serif !important; padding-top: 2px !important; -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
                .print-clone [dir="ltr"] { direction: ltr !important; text-align: left !important; }
                .print-clone [dir="rtl"] { direction: rtl !important; text-align: right !important; }
            `;
            clone.appendChild(style);
            clone.classList.add('print-clone');

            // Add generation info to the footer of the clone
            // (Removed as it is now natively included in InspectionReport.tsx)

            document.body.appendChild(clone);

            const qrContainer = clone.querySelector('.target-qr');
            if (qrContainer) {
                const originalCanvas = originalElement.querySelector('.target-qr canvas') as HTMLCanvasElement;
                if (originalCanvas) {
                    const img = document.createElement('img');
                    img.src = originalCanvas.toDataURL("image/png");
                    img.style.width = '100%'; img.style.height = '100%'; img.style.display = 'block';
                    qrContainer.innerHTML = ''; qrContainer.appendChild(img);
                }
            }

            const images = Array.from(clone.querySelectorAll('img'));
            const imagePromises = images.map(async (img) => {
                const src = img.getAttribute('src');
                if (src && !src.startsWith('data:')) {
                    try {
                        const base64 = await urlToBase64(src);
                        img.setAttribute('src', base64);
                    } catch (e) { }
                }
            });
            await Promise.all(imagePromises);
            await new Promise(r => setTimeout(r, 1000));

            setLoadingState('جاري التقاط الشاشة...');

            const canvas = await (window as any).html2canvas(clone, {
                useCORS: true, allowTaint: true, logging: false, scale: 3, windowWidth: 794, width: 794,
                scrollY: 0, scrollX: 0, x: 0, y: 0, backgroundColor: '#ffffff',
                onclone: (doc: Document) => { const el = doc.querySelector('.print-clone') as HTMLElement; if(el) el.style.transform = 'none'; }
            }) as HTMLCanvasElement;

            document.body.removeChild(clone);
            setLoadingState('جاري إنشاء ملف PDF...');

            const { jsPDF } = (window as any).jspdf;
            const imgData = canvas.toDataURL('image/jpeg', 0.98);
            const pdfWidth = 210; 
            const pdfHeight = (canvas.height * pdfWidth) / canvas.width;

            const pdf = new jsPDF({ orientation: 'p', unit: 'mm', format: [pdfWidth, pdfHeight] });
            pdf.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);

            // --- APPEND ATTACHMENTS (Excluding 'internal_draft') ---
            const attachments = originalRequest?.attached_files || [];
            const validAttachments = attachments.filter(f => f.type !== 'internal_draft');

            if (validAttachments.length > 0) {
                setLoadingState(`جاري إرفاق المستندات (${validAttachments.length})...`);
                
                for (let i = 0; i < validAttachments.length; i++) {
                    const file = validAttachments[i];
                    try {
                        const imgBase64 = await urlToBase64(file.data);
                        
                        // Add new A4 page
                        pdf.addPage([210, 297], 'p');
                        
                        // Calculate dimensions to fit image within A4 while maintaining aspect ratio
                        const imgProps = pdf.getImageProperties(imgBase64);
                        const pdfPageWidth = 210;
                        const pdfPageHeight = 297;
                        const margin = 0; // Full page
                        
                        const availWidth = pdfPageWidth - (margin * 2);
                        const availHeight = pdfPageHeight - (margin * 2);
                        
                        const widthRatio = availWidth / imgProps.width;
                        const heightRatio = availHeight / imgProps.height;
                        const ratio = Math.min(widthRatio, heightRatio);
                        
                        const finalW = imgProps.width * ratio;
                        const finalH = imgProps.height * ratio;
                        
                        // Center the image
                        const x = margin + (availWidth - finalW) / 2;
                        const y = margin + (availHeight - finalH) / 2;

                        pdf.addImage(imgBase64, 'JPEG', x, y, finalW, finalH, undefined, 'FAST');
                        
                    } catch (err) {
                        console.error(`Failed to add attachment ${file.name} to PDF`, err);
                    }
                }
            }
            // -----------------------------------------------------
            
            return pdf;
        } catch(e: any) {
            addNotification({ title: 'خطأ', message: 'فشل إنشاء الملف.', type: 'error' });
            return null;
        } finally {
            setIsGenerating(false); setLoadingState('');
        }
    };

    const getPdfFilename = () => {
        const make = request?.car_snapshot?.make_en || carMake?.name_en || carMake?.name_ar || '';
        const model = request?.car_snapshot?.model_en || carModel?.name_en || carModel?.name_ar || '';
        const year = request?.car_snapshot?.year || car?.year || '';
        const reqNum = request?.request_number || '';
        
        if (make && model && year) {
            return `${make} ${model} ${year} Rp${reqNum}.pdf`;
        }
        return `Report_${reqNum}.pdf`;
    };

    const generateNativePdfBlob = async (): Promise<Blob | null> => {
        if (!request || !client || !car || !inspectionType) return null;
        
        setIsGenerating(true);
        setLoadingState('جاري تجهيز البيانات...');

        try {
            if (isHandwritten) {
                const pdfInstance = await generatePdfInstance();
                if (pdfInstance) {
                    return pdfInstance.output('blob');
                }
                return null;
            }

            // 1. Capture QR Code if exists
            let qrCodeBase64 = undefined;
            const qrCanvas = document.querySelector('.target-qr canvas') as HTMLCanvasElement;
            if (qrCanvas) {
                qrCodeBase64 = qrCanvas.toDataURL('image/png');
            }

            setLoadingState('جاري معالجة الصور...');
            
            // 2. Prepare attachments (excluding internal drafts)
            const validAttachments = (originalRequest?.attached_files || []).filter(f => f.type !== 'internal_draft');
            
            // 3. Convert all essential images to base64 with compression to reduce PDF size
            const processImage = async (
                url: string,
                shouldCompress: boolean = true,
                preserveTransparency: boolean = false,
                maxWidth: number = 600,
                quality: number = 0.5
            ) => {
                if (!url) return undefined;
                try {
                    return await urlToBase64(url, shouldCompress, preserveTransparency, maxWidth, quality);
                } catch (e) {
                    console.warn('Failed to process image for PDF:', url);
                    return url;
                }
            };

            const [logoBase64, carLogoBase64, stampBase64] = await Promise.all([
                processImage(reportSettings.reportLogoUrl || '', true, true, 220),
                processImage(carMake?.logo_url || '', true, true, 150),
                processImage(reportSettings.workshopStampUrl || '', true, true, 150)
            ]);

            // Process finding images (use compact white-background JPEG to keep PDF small and avoid black backgrounds)
            setLoadingState('جاري ضغط صور الفحص...');
            const usedFindingIds = new Set(request.structured_findings?.map(f => f.findingId) || []);
            const processedPredefinedFindings = await Promise.all(predefinedFindings.map(async pf => {
                if (usedFindingIds.has(pf.id) && pf.reference_image) {
                    const base64 = await processImage(pf.reference_image, true, false, 300, 0.55);
                    return { ...pf, reference_image: base64 };
                }
                return pf;
            }));
            
            // Process note images
            const filteredGeneralNotes = ((request.general_notes as Note[]) || []).filter(n => n.text !== '__HANDWRITTEN_REPORT_TRUE__' && !n.text?.includes('__REPORT_READY_NOTIF_SENT__') && !n.text?.includes('إشعار جاهزية التقرير للعميل'));
            const processedGeneralNotes = await Promise.all(filteredGeneralNotes.map(async n => {
                if (n.image) {
                    const base64 = await processImage(n.image, true);
                    return { ...n, image: base64 };
                }
                return n;
            }));

            const processedCategoryNotes = { ...request.category_notes };
            for (const catId in processedCategoryNotes) {
                const notes = processedCategoryNotes[catId] as Note[];
                if (notes) {
                    processedCategoryNotes[catId] = await Promise.all(notes.map(async n => {
                        if (n.image) {
                            const base64 = await processImage(n.image, true);
                            return { ...n, image: base64 };
                        }
                        return n;
                    }));
                }
            }

            // Process attachments - these are usually the biggest part of the file size
            setLoadingState('جاري ضغط المرفقات...');
            const processedAttachments = await Promise.all(validAttachments.map(async (file) => {
                const base64 = await processImage(file.data, true);
                return { ...file, data: base64 || file.data };
            }));

            setLoadingState('جاري توليد ملف PDF...');

            const blob = await pdf(
                <OrderPdf 
                    request={{
                        ...request,
                        general_notes: processedGeneralNotes,
                        category_notes: processedCategoryNotes
                    }}
                    client={client}
                    car={car}
                    carMake={carMake ? { ...carMake, logo_url: carLogoBase64 || carMake.logo_url } : undefined}
                    carModel={carModel}
                    inspectionType={inspectionType}
                    customFindingCategories={effectiveCategories}
                    predefinedFindings={processedPredefinedFindings}
                    settings={{
                        ...settings,
                        reportSettings: {
                            ...reportSettings,
                            reportLogoUrl: logoBase64 || null,
                            workshopStampUrl: stampBase64 || null
                        }
                    }}
                    reportDirection={reportDirection}
                    qrCodeBase64={qrCodeBase64}
                    attachments={processedAttachments}
                    downloadedBy={authUser?.name}
                    downloadDateTime={reportDirection === 'ltr' ? new Date().toLocaleString('en-US') : formatArabicDateTime(new Date())}
                    technicians={technicians}
                    employees={employees}
                />
            ).toBlob();

            return blob;
        } catch (error: any) {
            console.error('Native PDF Generation Error:', error);
            addNotification({ title: 'خطأ', message: 'فشل إنشاء ملف PDF.', type: 'error' });
            return null;
        } finally {
            setIsGenerating(false);
            setLoadingState('');
        }
    };

    const uploadReportToStorage = async (blob: Blob): Promise<string> => {
        setLoadingState('جاري الرفع إلى الأرشيف...');
        const pdfFilename = getPdfFilename();
        const shortId = Math.random().toString(36).substring(2, 6);
        const customNameWithoutExt = pdfFilename.replace(/\.pdf$/, '') + `_v${shortId}`;
        const file = new File([blob], pdfFilename, { type: 'application/pdf' });
        const publicUrl = await uploadImage(file, 'reports', undefined, customNameWithoutExt);
        
        // Only update the database if we are NOT in translation mode
        if (originalRequest && !translatedRequest) {
            // Account for DB server trigger timestamp / minor client clock skew so reuse check stays accurate
            let generatedAtIso = new Date(Date.now() + 2000).toISOString();
            await updateRequest({ 
                id: originalRequest.id, 
                report_url: publicUrl, 
                report_generated_at: generatedAtIso 
            });

            // Verify server updated_at in case client clock is behind server clock by > 2s
            try {
                const { data: latestRow } = await supabase
                    .from('inspection_requests')
                    .select('updated_at')
                    .eq('id', originalRequest.id)
                    .single();
                if (latestRow?.updated_at) {
                    const serverUpdatedMs = new Date(latestRow.updated_at).getTime();
                    if (serverUpdatedMs >= new Date(generatedAtIso).getTime()) {
                        generatedAtIso = new Date(serverUpdatedMs + 2000).toISOString();
                        await updateRequest({
                            id: originalRequest.id,
                            report_generated_at: generatedAtIso
                        });
                    }
                }
            } catch {
                // Non-critical check
            }

            setDirectRequest(prev => prev ? {
                ...prev,
                report_url: publicUrl,
                report_generated_at: generatedAtIso
            } : prev);
        }
        return publicUrl;
    };

    const handleWhatsAppShare = () => {
        setIsWhatsAppRecipientModalOpen(true);
    };

    const handleSendReportReadyNotification = async () => {
        if (!originalRequest) return;
        
        // Safety guard: Max 2 sends
        const existingCount = (originalRequest.general_notes || []).filter(n => n.text && (n.text.includes("__REPORT_READY_NOTIF_SENT__") || n.text.includes("إشعار جاهزية التقرير للعميل"))).length;
        if (existingCount >= 2) {
            addNotification({ title: 'تنبيه', message: 'تم إرسال إشعار الجاهزية للعميل مرتين بالفعل (الحد الأقصى المسموح به).', type: 'warning' });
            return;
        }

        const phoneRaw = client?.phone;
        if (!phoneRaw) {
            addNotification({ title: 'خطأ', message: 'لا يوجد رقم هاتف مسجل لهذا العميل.', type: 'error' });
            return;
        }

        // Format phone number
        let phone = phoneRaw.replace(/\D/g, '');
        if (phone.startsWith('05')) {
            phone = '966' + phone.substring(1);
        } else if (phone.startsWith('5')) {
            phone = '966' + phone;
        }

        try {
            setIsSendingWhatsApp(true);
            
            const clientName = client?.name || 'العميل';
            const makeEn = originalRequest.car_snapshot?.make_en || carMake?.name_en || originalRequest.car_snapshot?.make_ar || carMake?.name_ar || '';
            const modelEn = originalRequest.car_snapshot?.model_en || carModel?.name_en || originalRequest.car_snapshot?.model_ar || carModel?.name_ar || '';
            const carYear = originalRequest.car_snapshot?.year || car?.year || '';
            const carDetailsFormatted = `*${makeEn} ${modelEn} ${carYear}*`.trim();
            const reviewLink = settings.reviewLink || settings.googleMapsLink || '';

            const notifMessage = `حياكم الله *${clientName}*،

تم الانتهاء من فحص مركبتكم ${carDetailsFormatted}، ويمكنكم التوجه إلى المكتب لاستلام التقرير.

⭐⭐⭐⭐⭐ نتشرف بتقييمكم لنا على Google ومشاركة تجربتكم مع مركزنا.
${reviewLink}

شكراً لثقتكم ونسعد بخدمتكم دائماً.
*إدارة مركز الراشد*`;

            const success = await sendWhatsAppMessage(phone, notifMessage, clientName);
            if (success) {
                // Record the notification in the general_notes with hidden system tag
                const updatedNotes = [...(originalRequest.general_notes || [])];
                const count = updatedNotes.filter(n => n.text && (n.text.includes("__REPORT_READY_NOTIF_SENT__") || n.text.includes("إشعار جاهزية التقرير للعميل"))).length + 1;
                const noteText = `__REPORT_READY_NOTIF_SENT__ (المرة ${count === 1 ? 'الأولى' : count === 2 ? 'الثانية' : count > 2 ? `الـ ${count}` : count})`;

                const newNote: Note = {
                    id: `notif-${Date.now()}`,
                    text: noteText,
                    authorId: authUser?.id || 'system',
                    authorName: authUser?.name || 'النظام'
                };
                updatedNotes.push(newNote);

                // Preserve existing report_url validity when only adding a hidden system notification tag (not rendered in PDF)
                const hadValidReportUrl = Boolean(
                    originalRequest.report_url &&
                    originalRequest.report_generated_at &&
                    new Date(originalRequest.report_generated_at).getTime() >= (originalRequest.updated_at ? new Date(originalRequest.updated_at).getTime() : 0)
                );

                const notifUpdatePayload: Partial<InspectionRequest> & { id: string } = {
                    id: originalRequest.id,
                    general_notes: updatedNotes
                };

                if (hadValidReportUrl && originalRequest.report_generated_at) {
                    const nextGenMs = Math.max(Date.now() + 2000, new Date(originalRequest.report_generated_at).getTime() + 2000);
                    notifUpdatePayload.report_generated_at = new Date(nextGenMs).toISOString();
                }

                await updateRequest(notifUpdatePayload);

                addNotification({ title: 'نجاح', message: 'تم إرسال إشعار جاهزية التقرير بنجاح.', type: 'success' });
            } else {
                addNotification({ title: 'خطأ', message: 'فشل إرسال إشعار جاهزية التقرير عبر واتساب.', type: 'error' });
            }
        } catch (error) {
            console.error('Ready notification error:', error);
            addNotification({ title: 'خطأ', message: 'حدث خطأ غير متوقع أثناء إرسال الإشعار.', type: 'error' });
        } finally {
            setIsSendingWhatsApp(false);
        }
    };

    const handleSendWhatsAppToRecipient = async (recipientPhone: string, recipientName: string) => {
        if (!recipientPhone) { addNotification({ title: 'بيانات ناقصة', message: 'رقم الهاتف غير متوفر.', type: 'warning' }); return; }
        if (isSendingWhatsApp) return;

        setIsSendingWhatsApp(true);
        try {
            // --- OPTIMIZATION: Check if we can reuse an existing report ---
            if (originalRequest?.report_url && originalRequest?.report_generated_at && !translatedRequest) {
                const generatedAt = new Date(originalRequest.report_generated_at).getTime();
                const updatedAt = originalRequest.updated_at ? new Date(originalRequest.updated_at).getTime() : 0;
                
                if (generatedAt >= updatedAt) {
                    try {
                        const response = await fetch(originalRequest.report_url, { method: 'HEAD' });
                        if (response.ok) {
                            // Send clean immutable URL without ?t= cache-buster so Supabase CDN cache is utilized
                            await openWhatsapp(originalRequest.report_url, recipientPhone, recipientName);
                            return;
                        } else {
                            console.log("Existing report URL returned non-OK status. Generating a new one.");
                        }
                    } catch (fetchError) {
                        console.log("Could not verify existing report URL. Generating a new one.", fetchError);
                    }
                }
            }

            // Otherwise, generate a new one
            const blob = await generateNativePdfBlob();
            if (!blob) return;
            
            const publicUrl = await uploadReportToStorage(blob);
            // Send clean immutable URL without ?t= cache-buster so Supabase CDN cache is utilized
            await openWhatsapp(publicUrl, recipientPhone, recipientName);
        } catch (error: any) { 
            console.error('WhatsApp Share Error:', error);
            addNotification({ title: 'خطأ', message: 'فشل الإرسال.', type: 'error' }); 
        } finally {
            setLoadingState('');
            setIsSendingWhatsApp(false);
        }
    };

    const openWhatsapp = async (link: string, recipientPhone: string, recipientName: string) => {
        let phone = recipientPhone.replace(/\D/g, '') || ''; 
        if (phone.startsWith('05')) phone = '966' + phone.substring(1);
        else if (phone.length === 9 && phone.startsWith('5')) phone = '966' + phone;

        // Message is still formatted for the client as requested
        const clientNameRaw = client?.name || 'العميل';
        const clientNameFormatted = `*${clientNameRaw}*`;
        
        let carDisplay = '';
        if (originalRequest?.car_snapshot) {
            const snap = originalRequest.car_snapshot;
            carDisplay = `*${snap.make_en || snap.make_ar} ${snap.model_en || snap.model_ar} ${snap.year || ''}*`.trim();
        } else {
            const carInfoEn = `*${carMake?.name_en || carMake?.name_ar || ''} ${carModel?.name_en || carModel?.name_ar || ''}*`.trim();
            const carYear = car?.year || '';
            carDisplay = `${carInfoEn} ${carYear}`.trim();
        }

        const workshopName = `*${settings.appName}*`;
        const reviewLink = reportSettings.qrCodeContent || settings.googleMapsLink || '';

        const reportInstruction = settings.whatsappMode === 'api' ? '' : ' يمكنكم استعراض التفاصيل الكاملة من خلال الرابط:';
        const message = `تحية طيبة، السيد/ة ${clientNameFormatted} المحترم/ة،\n\nنود إفادتكم بصدور تقرير الفحص الفني لمركبتكم ${carDisplay}.${reportInstruction}\n🔗 ${link}\n\nنسعى دوماً لتقديم أفضل تجربة لعملائنا، لذا تهمنا مشاركتكم لتقييم الخدمة عبر الرابط التالي:\n⭐ ${reviewLink}\n\nمع خالص التقدير، إدارة وفريق ${workshopName}`;
        
        await sendWhatsAppMessage(phone, message, recipientName);
    };

    const handleDownloadPdf = async () => {
        const pdf = await generatePdfInstance();
        if (pdf) pdf.save(getPdfFilename());
    };

    const handleDownloadNativePdf = async () => {
        try {
            const blob = await generateNativePdfBlob();
            if (!blob) return;

            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = getPdfFilename();
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            URL.revokeObjectURL(url);

            addNotification({ title: 'تم بنجاح', message: 'تم تحميل التقرير محلياً بنجاح.', type: 'success' });
        } catch (error) {
            console.error('Download error:', error);
            addNotification({ title: 'خطأ', message: 'فشل تحميل التقرير.', type: 'error' });
        } finally {
            setLoadingState('');
        }
    };

    const assignedTechsGrouped = useMemo(() => {
        if (!originalRequest?.technician_assignments) return [];
        
        const colorStyles = [
            { bg: 'bg-blue-50 dark:bg-blue-900/20', text: 'text-blue-700 dark:text-blue-300', border: 'border-blue-200 dark:border-blue-800', muted: 'text-blue-500 dark:text-blue-400' },
            { bg: 'bg-emerald-50 dark:bg-emerald-900/20', text: 'text-emerald-700 dark:text-emerald-300', border: 'border-emerald-200 dark:border-emerald-800', muted: 'text-emerald-600 dark:text-emerald-500' },
            { bg: 'bg-purple-50 dark:bg-purple-900/20', text: 'text-purple-700 dark:text-purple-300', border: 'border-purple-200 dark:border-purple-800', muted: 'text-purple-500 dark:text-purple-400' },
            { bg: 'bg-amber-50 dark:bg-amber-900/20', text: 'text-amber-700 dark:text-amber-300', border: 'border-amber-200 dark:border-amber-800', muted: 'text-amber-600 dark:text-amber-500' },
            { bg: 'bg-rose-50 dark:bg-rose-900/20', text: 'text-rose-700 dark:text-rose-300', border: 'border-rose-200 dark:border-rose-800', muted: 'text-rose-500 dark:text-rose-400' },
            { bg: 'bg-cyan-50 dark:bg-cyan-900/20', text: 'text-cyan-700 dark:text-cyan-300', border: 'border-cyan-200 dark:border-cyan-800', muted: 'text-cyan-600 dark:text-cyan-500' },
        ];

        const result: { categoryName: string; names: string[]; style: typeof colorStyles[0] }[] = [];
        let colorIdx = 0;
        const safeCategories = Array.isArray(customFindingCategories) ? customFindingCategories : [];
        const techList = Array.isArray(technicians) ? technicians : [];
        const empList = Array.isArray(employees) ? employees : [];
        
        if (originalRequest?.technician_assignments && typeof originalRequest.technician_assignments === 'object') {
            Object.entries(originalRequest.technician_assignments).forEach(([catId, assignedIds]) => {
                if (!Array.isArray(assignedIds) || assignedIds.length === 0) return;
                const category = safeCategories.find(c => c && c.id === catId);
                const catName = category ? category.name : catId;
                
                const techNames = techList.filter(t => t && assignedIds.includes(t.id)).map(t => t.name);
                const empNames = empList.filter(e => e && assignedIds.includes(e.id)).map(e => e.name);
                const allNames = [...techNames, ...empNames];
                
                if (allNames.length > 0) {
                    result.push({ 
                        categoryName: catName, 
                        names: allNames,
                        style: colorStyles[colorIdx % colorStyles.length]
                    });
                    colorIdx++;
                }
            });
        }
        return result;
    }, [originalRequest?.technician_assignments, customFindingCategories, technicians, employees]);

    useEffect(() => {
        const handleWindowDragOver = (e: DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(true);
        };

        const handleWindowDrop = (e: DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            setIsDragging(false);
            const files = Array.from(e.dataTransfer?.files || []);
            if (files.length > 0) {
                handleFiles(files);
            }
        };

        const handleWindowDragLeave = (e: DragEvent) => {
            if (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight) {
                setIsDragging(false);
            }
        };

        window.addEventListener('dragover', handleWindowDragOver);
        window.addEventListener('dragleave', handleWindowDragLeave);
        window.addEventListener('drop', handleWindowDrop);

        return () => {
            window.removeEventListener('dragover', handleWindowDragOver);
            window.removeEventListener('dragleave', handleWindowDragLeave);
            window.removeEventListener('drop', handleWindowDrop);
        };
    }, [originalRequest]); // Re-bind if request changes

    if (!request || !isDataReady) {
        return (
            <div className="flex flex-col items-center justify-center h-screen text-center p-4">
                <RefreshCwIcon className="animate-spin h-10 w-10 text-blue-600 mx-auto mb-4" />
                <p className="text-xl text-gray-700 dark:text-gray-300">{ request ? 'جاري تحميل بيانات التقرير...' : 'لم يتم العثور على الطلب.' }</p>
                { !request && (
                    fromPrint ? (
                        <Button onClick={() => window.close()} className="mt-4 bg-slate-100 text-slate-700 hover:bg-slate-200">إغلاق الصفحة</Button>
                    ) : (
                        <Button onClick={() => setPage('requests')} className="mt-4">العودة</Button>
                    )
                ) }
            </div>
        );
    }

    return (
        <div className="bg-white dark:bg-gray-900 h-screen max-h-screen flex flex-col overflow-hidden print:!bg-white print:!min-h-0 print:!h-auto print:!max-h-none print:!overflow-visible print:!border-none relative">
            {/* Drag and Drop Overlay */}
            <AnimatePresence>
                {isDragging && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[100] bg-blue-600/20 backdrop-blur-sm border-4 border-dashed border-blue-500 m-4 rounded-3xl flex flex-col items-center justify-center pointer-events-none"
                    >
                        <div className="bg-white dark:bg-slate-800 p-8 rounded-2xl shadow-2xl flex flex-col items-center gap-4 scale-110">
                            <div className="w-20 h-20 bg-blue-100 dark:bg-blue-900/30 rounded-full flex items-center justify-center animate-bounce">
                                <UploadIcon className="w-10 h-10 text-blue-600" />
                            </div>
                            <div className="text-center">
                                <h3 className="text-2xl font-black text-slate-800 dark:text-white mb-2">أفلت الملفات هنا</h3>
                                <p className="text-slate-600 dark:text-slate-400 font-bold">لرفع ملفات PDF أو الصور تلقائياً للمرفقات</p>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Processing Files Overlay */}
            <AnimatePresence>
                {isProcessingFiles && (
                    <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="fixed inset-0 z-[110] bg-slate-900/60 backdrop-blur-md flex flex-col items-center justify-center"
                    >
                        <div className="bg-white dark:bg-slate-800 p-8 rounded-3xl shadow-2xl flex flex-col items-center gap-6 max-w-sm w-full mx-4 border border-white/20">
                            <div className="relative">
                                <div className="w-20 h-20 border-4 border-blue-100 dark:border-blue-900/30 rounded-full"></div>
                                <div className="w-20 h-20 border-4 border-blue-600 border-t-transparent rounded-full animate-spin absolute top-0 left-0"></div>
                                <UploadIcon className="w-8 h-8 text-blue-600 absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2" />
                            </div>
                            <div className="text-center">
                                <h3 className="text-xl font-black text-slate-800 dark:text-white mb-2">جاري المعالجة والإرفاق</h3>
                                <p className="text-slate-600 dark:text-slate-400 font-bold text-sm">
                                    {isExtractingPdf ? 'جاري استخراج صفحات PDF وتنسيقها...' : 'جاري ضغط الصور ورفعها للأرشيف...'}
                                </p>
                            </div>
                            <div className="w-full bg-slate-100 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                                <motion.div 
                                    className="bg-blue-600 h-full"
                                    animate={{ 
                                        width: ["0%", "100%"],
                                        transition: { duration: 2, repeat: Infinity, ease: "easeInOut" }
                                    }}
                                />
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
            <header className="no-print bg-white/95 dark:bg-slate-800/95 backdrop-blur-md p-2 sm:p-4 shadow-md sticky top-0 z-50 flex-shrink-0 border-b border-slate-200 dark:border-slate-700">
                <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center gap-3">
                    <div className="flex items-center justify-between w-full md:w-auto md:min-w-[150px]">
                        <h2 className="text-base sm:text-xl font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2 whitespace-nowrap">
                            معاينة التقرير
                            {translatedRequest && <span className="hidden sm:inline-block text-[10px] bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full border border-purple-200">مترجم</span>}
                            {isHandwritten && <span className="text-[10px] bg-amber-100 text-amber-700 dark:bg-amber-900/35 dark:text-amber-300 px-2 py-0.5 rounded-full border border-amber-200 dark:border-amber-800">تقرير يدوي / مسودة ورق</span>}
                        </h2>
                        <div className="md:hidden">
                            {/* Mobile specific shortcuts if needed */}
                        </div>
                    </div>
                    
                    <div className="flex-grow flex items-center justify-center w-full py-1">
                        <div className="flex flex-wrap items-center justify-center gap-2 px-2">
                            {!fromPrint && (
                                <Button variant="secondary" onClick={isSendingWhatsApp ? undefined : goBack} size="sm" disabled={isGenerating || isSendingWhatsApp} className="flex-shrink-0">
                                    <Icon name="back" className="w-4 h-4 transform scale-x-[-1]" />
                                    <span className="hidden sm:inline ms-1">العودة</span>
                                </Button>
                            )}
                            {fromPrint && (
                                <Button variant="secondary" onClick={isSendingWhatsApp ? undefined : () => window.close()} size="sm" className="bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 flex-shrink-0" disabled={isSendingWhatsApp}>
                                    <Icon name="close" className="w-4 h-4" />
                                    <span className="hidden sm:inline ms-1">إغلاق الصفحة</span>
                                </Button>
                            )}

                            {originalRequest?.status !== RequestStatus.COMPLETE && (
                                <Button 
                                    variant="primary" 
                                    onClick={handleCompleteRequest} 
                                    size="sm" 
                                    className="bg-green-600 hover:bg-green-700 text-white border-green-700 sm:px-4 flex-shrink-0"
                                    disabled={isGenerating || isSendingWhatsApp}
                                >
                                    <CheckCircleIcon className="w-4 h-4" />
                                    <span className="hidden sm:inline ms-1">إكمال الطلب</span>
                                </Button>
                            )}
                            
                            
                            <Button
                                variant="secondary"
                                onClick={() => !isSendingWhatsApp && setIsPaperModalOpen(true)}
                                size="sm"
                                className="bg-orange-50 text-orange-700 border-orange-200 hover:bg-orange-100 flex-shrink-0"
                                disabled={isSendingWhatsApp}
                            >
                                <Icon name="folder-open" className="w-4 h-4" />
                                <span className="hidden sm:inline ms-1">المرفقات ({paperImages.length})</span>
                            </Button>

                            {translatedRequest && (
                                <div className="flex items-center gap-1.5 px-2.5 py-1 bg-purple-50 dark:bg-purple-950/60 border border-purple-200 dark:border-purple-800 rounded-full text-xs font-bold text-purple-700 dark:text-purple-300 shadow-sm animate-fade-in flex-shrink-0">
                                    <SparklesIcon className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                                    <span>
                                        {translationInfo?.mode === 'bilingual'
                                            ? `ثنائي اللغة (${translationInfo.langName})`
                                            : translationInfo?.langName ? `مترجم: ${translationInfo.langName}` : 'مترجم'}
                                    </span>
                                    <button
                                        onClick={handleClearTranslation}
                                        className="hover:bg-purple-200 dark:hover:bg-purple-800 rounded-full p-0.5 ms-0.5 transition-colors text-purple-600 dark:text-purple-300"
                                        title="إلغاء الترجمة والعودة للأصل"
                                    >
                                        <Icon name="close" className="w-3.5 h-3.5" />
                                    </button>
                                </div>
                            )}

                            <div className="relative flex-shrink-0">
                                <Button 
                                    variant="secondary" 
                                    size="sm" 
                                    className="text-slate-700 border-slate-200 hover:bg-slate-50 flex items-center gap-1"
                                    onClick={() => setIsExtraMenuOpen(!isExtraMenuOpen)}
                                    disabled={isSendingWhatsApp}
                                >
                                    <SparklesIcon className="w-4 h-4 text-blue-500" />
                                    <span className="hidden sm:inline">أدوات الذكاء</span>
                                    <Icon name="chevron-down" className={`w-3 h-3 transition-transform ${isExtraMenuOpen ? 'rotate-180' : ''}`} />
                                </Button>

                                <AnimatePresence>
                                    {isExtraMenuOpen && (
                                        <>
                                            <div className="fixed inset-0 z-10" onClick={() => setIsExtraMenuOpen(false)} />
                                            <motion.div 
                                                initial={{ opacity: 0, y: 10, scale: 0.95 }}
                                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                                exit={{ opacity: 0, y: 10, scale: 0.95 }}
                                                className="absolute top-full mt-2 right-0 w-56 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 py-2 z-20 overflow-hidden"
                                            >
                                                <button 
                                                    onClick={() => { setIsAiModalOpen(true); setIsExtraMenuOpen(false); }} 
                                                    className="w-full flex items-center gap-3 px-4 py-3 text-sm font-bold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-900/30 transition-colors"
                                                >
                                                    <SparklesIcon className="w-4 h-4 text-blue-500" />
                                                    <span>تحليل التقرير (AI)</span>
                                                </button>
                                                
                                                <div className="h-px bg-slate-100 dark:bg-slate-700 mx-2" />

                                                {translatedRequest ? (
                                                    <button 
                                                        onClick={() => { handleClearTranslation(); setIsExtraMenuOpen(false); }} 
                                                        className="w-full flex items-center gap-3 px-4 py-3 text-sm font-bold text-purple-700 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/30 transition-colors"
                                                    >
                                                        <Icon name="refresh-cw" className="w-4 h-4" />
                                                        <span>إلغاء الترجمة (العودة للأصل)</span>
                                                    </button>
                                                ) : (
                                                    <button 
                                                        onClick={() => { setIsTranslationModalOpen(true); setIsExtraMenuOpen(false); }} 
                                                        className="w-full flex items-center gap-3 px-4 py-3 text-sm font-bold text-purple-600 dark:text-purple-400 hover:bg-purple-50 dark:hover:bg-purple-900/30 transition-colors"
                                                    >
                                                        <SparklesIcon className="w-4 h-4 text-purple-500" />
                                                        <span>ترجمة التقرير (ثنائي اللغة)</span>
                                                    </button>
                                                )}
                                            </motion.div>
                                        </>
                                    )}
                                </AnimatePresence>
                            </div>

                            <Button onClick={handleWhatsAppShare} variant="whatsapp" size="sm" disabled={isGenerating || isSendingWhatsApp} className={`flex-shrink-0 ${isSendingWhatsApp ? 'opacity-90' : ''}`}>
                                {isSendingWhatsApp ? (
                                    <RefreshCwIcon className="w-4 h-4 animate-spin" />
                                ) : (
                                    <WhatsappIcon className="w-4 h-4" />
                                )}
                                <span className="hidden sm:inline ms-1">{isSendingWhatsApp ? 'جاري الإرسال...' : 'إرسال واتساب'}</span>
                            </Button>
                            
                            {whatsappApiStatus === 'connected' && (
                                <Button 
                                    onClick={handleSendReportReadyNotification} 
                                    variant="whatsapp" 
                                    size="sm" 
                                    className="lg:hidden flex-shrink-0 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-500 text-white border-emerald-700"
                                    disabled={isSendingWhatsApp || sentCount >= 2 || originalRequest?.status === RequestStatus.COMPLETE || client?.phone === '0000000000'}
                                >
                                    <WhatsappIcon className="w-4 h-4" />
                                    <span className="hidden sm:inline ms-1">{originalRequest?.status === RequestStatus.COMPLETE ? 'الطلب مكتمل' : client?.phone === '0000000000' ? 'رقم غير صالح' : 'إشعار الجاهزية'}</span>
                                    <span className="ms-1 bg-white/20 dark:bg-black/20 px-1.5 py-0.5 rounded-full text-[9px] font-bold">
                                        {sentCount === 0 ? '0/2' : sentCount === 1 ? '1/2' : '2/2'}
                                    </span>
                                </Button>
                            )}
                            <Button variant="secondary" onClick={handlePrint} size="sm" className="flex-shrink-0" disabled={isGenerating || isSendingWhatsApp}>
                                <Icon name="print" className="w-4 h-4" />
                                <span className="hidden sm:inline ms-1">طباعة</span>
                            </Button>
                            <Button onClick={handleDownloadNativePdf} size="sm" className="flex-shrink-0" disabled={isGenerating || isSendingWhatsApp}>
                                <Icon name="document-report" className="w-4 h-4" />
                                <span className="hidden sm:inline ms-1">PDF</span>
                            </Button>
                        </div>
                    </div>
                    
                    <div className="hidden md:block md:min-w-[150px]">
                        {/* Placeholder to balance the header if title is on the left */}
                    </div>
                </div>
            </header>
            
            {isReportEmpty && (
                <div className="no-print bg-amber-50 dark:bg-amber-900/30 border-b border-amber-200 dark:border-amber-800 p-3 sm:p-4 shadow-inner flex items-center justify-center gap-3 text-amber-800 dark:text-amber-200 z-40 relative flex-shrink-0">
                    <Icon name="search" className="w-6 h-6 animate-pulse flex-shrink-0" />
                    <div>
                        <p className="font-bold text-sm sm:text-base">تنبيه: التقرير فارغ من البيانات</p>
                        <p className="text-xs sm:text-sm mt-0.5 opacity-90">يُرجى مراجعة <strong className="underline decoration-amber-400 dark:decoration-amber-600 underline-offset-4 font-black">مسودة الطلب الموجودة في المرفقات</strong> لمعرفة التفاصيل.</p>
                    </div>
                </div>
            )}

            {/* Small screen assigned technicians bar */}
            <div className="md:hidden flex items-center overflow-x-auto py-2 px-4 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 scrollbar-hide gap-2 no-print flex-shrink-0">
                <Button 
                    variant="secondary" 
                    onClick={() => setIsTechnicianModalOpen(true)} 
                    size="sm" 
                    className="bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 flex-shrink-0 shadow-sm"
                    disabled={isSendingWhatsApp || originalRequest?.status === RequestStatus.COMPLETE}
                >
                    <UserCircleIcon className="w-4 h-4" />
                    <span className="ms-1 font-bold text-xs">الفنيين</span>
                </Button>
                {assignedTechsGrouped.length > 0 ? (
                    assignedTechsGrouped.map((group, idx) => (
                        <div key={idx} className={`flex items-center gap-1 ${group.style.bg} px-2.5 py-1.5 rounded-full border ${group.style.border} whitespace-nowrap shadow-sm`}>
                            <span className={`text-[10px] font-bold ${group.style.muted}`}>{group.categoryName}:</span>
                            <span className={`text-xs font-semibold ${group.style.text}`}>{group.names.join('، ')}</span>
                        </div>
                    ))
                ) : (
                    <span className="text-xs font-medium text-slate-400 ms-2 whitespace-nowrap">لم يتم تعيين فنيين</span>
                )}
            </div>
            
            {isGenerating && (
                <div className="fixed inset-0 z-[100] bg-black/80 flex flex-col items-center justify-center text-white backdrop-blur-sm">
                    <div className="w-16 h-16 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mb-6"></div>
                    <p className="text-2xl font-bold mb-2">{loadingState}</p>
                    <p className="text-sm opacity-75">يرجى الانتظار...</p>
                </div>
            )}

            {/* Old Report Notice for Small/Medium Screens (Preview Only - Strictly Hidden in Print & PDF) */}
            {oldReportInfo && (
                <div className={`no-print print:hidden lg:hidden px-3 py-2.5 border-b flex items-center justify-between gap-3 flex-shrink-0 z-40 ${
                    oldReportInfo.isSevere
                        ? 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-800 text-red-800 dark:text-red-200'
                        : 'bg-amber-50 dark:bg-amber-950/60 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                }`}>
                    <div className="flex items-center gap-2.5 min-w-0">
                        <span className={`w-2.5 h-2.5 rounded-full animate-ping flex-shrink-0 ${oldReportInfo.isSevere ? 'bg-red-500' : 'bg-amber-500'}`} />
                        <AlertTriangleIcon className={`w-5 h-5 flex-shrink-0 ${oldReportInfo.isSevere ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}`} />
                        <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-black truncate">
                                تنبيه: تقرير قديم ({oldReportInfo.ageText})
                            </p>
                            <p className="text-[11px] font-bold opacity-90">
                                تاريخ الطلب: <span dir="ltr" className="font-mono">{oldReportInfo.formattedDate}</span> • للمعاينة فقط
                            </p>
                        </div>
                    </div>
                </div>
            )}
            
            <main className="flex-1 bg-gray-200 dark:bg-gray-900/50 py-8 overflow-y-auto overflow-x-auto print-container print:!py-0 print:!bg-white print:!overflow-visible print:!px-0 print:!mx-0 print:!border-none" dir={reportDirection}>
                <div className="flex justify-center w-full min-h-full print:block print:!w-full print:!h-auto print:!m-0 print:!p-0 print:!bg-white print:!border-none print:!overflow-visible">
                    <div className="origin-top transition-transform duration-200 print:transform-none print:!m-0 print:!p-0 print:!bg-white print:!border-none print:!overflow-visible print:!h-auto print:!w-full" style={{ transform: `scale(${previewScale})`, marginBottom: `-${(1 - previewScale) * 100}%` }}>
                        <div className="report-wrapper bg-white shadow-2xl print:shadow-none mx-auto overflow-hidden print:!overflow-visible print:!h-auto print:!min-h-0 print:!w-full print:!max-w-none print:!m-0 print:!p-0 print:!bg-white print:!border-none print:!ring-0" style={{ width: '210mm', minHeight: '297mm' }}>
                            { isHandwritten ? (
                                    <div className="w-full flex flex-col bg-white" ref={reportRef}>
                                        {paperImages.length > 0 ? (
                                            <div className="flex flex-col gap-4 print:gap-0 print:block">
                                                {paperImages.map((file, idx) => (
                                                    <div key={idx} className="w-full print:break-before-page print:mb-0 mb-4 flex print:items-center print:justify-center print:h-[270mm] print:overflow-hidden relative">
                                                        <img 
                                                            src={file.data} 
                                                            alt={`Scanned Draft Page ${idx + 1}`} 
                                                            className="max-w-full h-auto object-contain print:border-none print:rounded-none border rounded-lg mx-auto print:max-h-[260mm] print:max-w-[190mm]" 
                                                            style={{ pageBreakInside: 'avoid' }} 
                                                        />
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            <div className="p-12 text-center text-slate-500 flex flex-col items-center justify-center gap-4">
                                                <div className="p-4 bg-amber-50 rounded-full text-amber-500">
                                                    <Icon name="edit" className="w-12 h-12 animate-pulse" />
                                                </div>
                                                <h3 className="text-xl font-bold">التقرير يدوي، لكن لا توجد أوراق مرفوعة!</h3>
                                                <p className="text-sm text-slate-400 max-w-md">يرجى الضغط على زر "المرفقات" بالأسفل ورفع صفحات التقرير اليدوي الـ (PDF أو الصور) لكي تظهر هنا ويتم إنشاء التقرير بشكل صحيح.</p>
                                            </div>
                                        )}
                                    </div>
                                ) : client && car && inspectionType ? (
                                    <>
                                        <InspectionReport
                                            ref={reportRef}
                                            request={request}
                                            client={client}
                                            car={car}
                                            carMake={carMake}
                                            carModel={carModel}
                                            inspectionType={inspectionType}
                                            customFindingCategories={effectiveCategories}
                                            predefinedFindings={predefinedFindings}
                                            settings={{ ...settings, reportSettings: reportSettings }}
                                            isPrintView={true}
                                            reportDirection={reportDirection}
                                        />
                                        {publicImages.length > 0 && (
                                            <div className="w-full mt-4 print:mt-0 p-4 print:p-0">
                                                <h3 className="text-xl font-bold mb-4 text-slate-800 print:hidden" style={{ fontFamily: reportSettings.fontFamily }}>
                                                    المرفقات ({publicImages.length})
                                                </h3>
                                                <div className="flex flex-col gap-4 print:gap-0 print:block">
                                                    {publicImages.map((file, idx) => (
                                                        <div key={idx} className="w-full print:break-before-page print:mb-0 mb-4 flex print:items-center print:justify-center print:h-[270mm] print:overflow-hidden relative">
                                                            <img src={file.data} alt={`Attachment ${idx + 1}`} loading="lazy" decoding="async" className="max-w-full h-auto object-contain print:border-none print:rounded-none border rounded-lg mx-auto print:max-h-[260mm] print:max-w-[190mm]" style={{ pageBreakInside: 'avoid' }} />
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </>
                                )
                                 : <div className="p-8 text-center text-slate-500">جاري تحميل البيانات...</div>
                            }
                        </div>
                    </div>
                </div>
            </main>

            {originalRequest && (
                <ReportTranslationModal 
                    isOpen={isTranslationModalOpen}
                    onClose={() => setIsTranslationModalOpen(false)}
                    originalRequest={originalRequest}
                    originalSettings={settings.reportSettings}
                    categories={customFindingCategories}
                    apiKey={settings.geminiApiKey}
                    addNotification={addNotification}
                    onTranslateComplete={handleTranslateComplete}
                />
            )}

            {originalRequest && (
                <AiAnalysisModal
                    isOpen={isAiModalOpen}
                    onClose={() => setIsAiModalOpen(false)}
                    request={originalRequest}
                    categories={customFindingCategories}
                    predefinedFindings={predefinedFindings}
                    apiKey={settings.geminiApiKey}
                    addNotification={addNotification}
                    onSave={handleSaveAiAnalysis}
                />
            )}

            {/* Paper Archive Viewer & Manager Modal */}
            <Modal isOpen={isPaperModalOpen} onClose={() => setIsPaperModalOpen(false)} title="أرشيف الطلب (المرفقات)" size="4xl">
                <div className="flex flex-col h-[85vh] md:h-[70vh]">
                    <div className="flex-1 flex flex-col min-h-0 bg-slate-50 dark:bg-slate-900/50 rounded-xl border dark:border-slate-700 p-4 overflow-hidden">
                        
                        {/* Header */}
                        <div className="flex justify-between items-center mb-3 flex-shrink-0">
                            <h4 className="font-bold text-slate-700 dark:text-slate-300 flex items-center gap-2">
                                <Icon name="gallery" className="w-4 h-4" /> الصفحات المحفوظة ({displayedImages.length})
                            </h4>
                            {isLoadingDetails && (
                                <div className="text-xs text-blue-500 flex items-center gap-1 animate-pulse">
                                    <RefreshCwIcon className="w-3 h-3 animate-spin"/>
                                    جاري التحديث...
                                </div>
                            )}
                        </div>
                        
                        {/* Tabs */}
                        <div className="flex border-b dark:border-slate-700 mb-4">
                            <button
                                className={`flex-1 py-2 text-sm font-bold transition-colors ${activeArchiveTab === 'all' ? 'border-b-2 border-slate-600 text-slate-900 dark:text-white' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300'}`}
                                onClick={() => setActiveArchiveTab('all')}
                            >
                                    الكل ({paperImages.length})
                            </button>
                            <button
                                className={`flex-1 py-2 text-sm font-bold transition-colors ${activeArchiveTab === 'public' ? 'border-b-2 border-blue-600 text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300'}`}
                                onClick={() => setActiveArchiveTab('public')}
                            >
                                    مرفقات التقرير ({publicImages.length})
                            </button>
                            <button
                                className={`flex-1 py-2 text-sm font-bold transition-colors ${activeArchiveTab === 'internal' ? 'border-b-2 border-yellow-500 text-yellow-600 dark:text-yellow-400' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300'}`}
                                    onClick={() => setActiveArchiveTab('internal')}
                            >
                                    مسودات داخلية ({internalImages.length})
                            </button>
                        </div>

                        {/* NEW: Contextual Actions Toolbar */}
                        <div className="mb-4 flex flex-col gap-3">
                            {isExtractingPdf && (
                                <div className="p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg animate-pulse flex items-center justify-center gap-3">
                                    <RefreshCwIcon className="w-5 h-5 text-blue-600 animate-spin" />
                                    <span className="text-sm font-bold text-blue-700 dark:text-blue-300">جاري استخراج الصفحات من ملف PDF...</span>
                                </div>
                            )}
                            {activeArchiveTab === 'public' && (
                                <div className="flex gap-2">
                                    <button onClick={() => handleUploadClick('manual_paper')} disabled={isUploading || isExtractingPdf} className="flex-1 flex items-center justify-center gap-2 p-3 rounded-lg border cursor-pointer transition-all bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-300 dark:border-blue-800">
                                        <UploadIcon className="w-5 h-5" />
                                        <span className="font-bold text-sm">إضافة مرفق جديد (ملون)</span>
                                    </button>
                                    <button 
                                        onClick={() => { setCurrentUploadType('manual_paper'); pdfInputRef.current?.click(); }} 
                                        disabled={isUploading || isExtractingPdf}
                                        className="p-3 rounded-lg border bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-100 transition-all flex items-center justify-center gap-2"
                                        title="رفع ملف PDF"
                                    >
                                        <Icon name="document-report" className="w-5 h-5" />
                                        <span className="font-bold text-sm hidden sm:inline">رفع PDF</span>
                                    </button>
                                </div>
                            )}
                            
                            {activeArchiveTab === 'internal' && (
                                <div className="flex gap-2">
                                    <button onClick={() => handleUploadClick('internal_draft')} disabled={isUploading || isExtractingPdf} className="flex-1 flex items-center justify-center gap-2 p-3 rounded-lg border cursor-pointer transition-all bg-yellow-50 text-yellow-700 border-yellow-200 hover:bg-yellow-100 dark:bg-yellow-900/30 dark:text-yellow-300 dark:border-yellow-800">
                                        <Icon name="edit" className="w-5 h-5" />
                                        <span className="font-bold text-sm">إضافة مسودة (داخلي)</span>
                                    </button>
                                    <button 
                                        onClick={() => { setCurrentUploadType('internal_draft'); pdfInputRef.current?.click(); }} 
                                        disabled={isUploading || isExtractingPdf}
                                        className="p-3 rounded-lg border bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 hover:bg-red-100 transition-all flex items-center justify-center gap-2"
                                        title="رفع ملف PDF"
                                    >
                                        <Icon name="document-report" className="w-5 h-5" />
                                        <span className="font-bold text-sm hidden sm:inline">رفع PDF</span>
                                    </button>
                                </div>
                            )}

                            {activeArchiveTab === 'all' && (
                                <div className="p-3 bg-slate-100 dark:bg-slate-800 rounded-lg text-center text-slate-500 text-sm">
                                    يرجى اختيار تبويب "مرفقات التقرير" أو "مسودات داخلية" لإضافة ملفات جديدة.
                                </div>
                            )}

                            {/* Upload Stats */}
                            {uploadStats && (
                                <div className="p-3 bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg animate-fade-in shadow-sm flex justify-between items-center">
                                    <div className="flex items-center gap-2">
                                        <CheckCircleIcon className="w-4 h-4 text-green-600"/>
                                        <span className="text-xs font-bold text-green-700 dark:text-green-300">تم الرفع بنجاح (توفير {uploadStats.savings}%)</span>
                                    </div>
                                    <div className="text-[10px] text-slate-500">
                                        {uploadStats.original} ➜ <span className="font-bold text-green-600">{uploadStats.compressed}</span>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Gallery Grid */}
                        <div className="flex-1 overflow-y-auto custom-scrollbar p-1">
                            {displayedImages.length > 0 ? (
                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                                    {displayedImages.map((file, idx) => (
                                        <div key={file.data || idx} className="relative group rounded-lg overflow-hidden border dark:border-slate-600 bg-white dark:bg-slate-800 shadow-sm aspect-[3/4]">
                                            <img src={file.data} alt={`Page ${idx + 1}`} className="w-full h-full object-cover" />
                                            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                                                <a href={file.data} target="_blank" rel="noopener noreferrer" className="p-2 bg-white rounded-full text-slate-800 hover:bg-blue-50 transition-colors">
                                                    <Icon name="eye" className="w-4 h-4" />
                                                </a>
                                                <button onClick={() => initiateDelete(file)} className="p-2 bg-white rounded-full text-red-600 hover:bg-red-50 transition-colors">
                                                    <TrashIcon className="w-4 h-4" />
                                                </button>
                                            </div>
                                            <div className="absolute bottom-0 left-0 right-0 bg-black/50 text-white text-[9px] p-1 text-center truncate">
                                                {file.name}
                                                {file.type === 'internal_draft' && <span className="block text-[8px] text-yellow-300">(مسودة)</span>}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="h-full flex flex-col items-center justify-center text-slate-400">
                                    <Icon name="folder-open" className="w-12 h-12 mb-2 opacity-20" />
                                    <p className="text-sm">لا توجد صفحات في هذا القسم.</p>
                                </div>
                            )}
                        </div>
                    </div>
                    
                    <div className="pt-4 mt-4 border-t dark:border-slate-700 flex justify-end flex-shrink-0">
                        <Button variant="secondary" onClick={() => setIsPaperModalOpen(false)}>إغلاق</Button>
                    </div>
                </div>
            </Modal>
            
            <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleFileSelected} className="hidden" />
            <input ref={pdfInputRef} type="file" accept="application/pdf" multiple onChange={handleFileSelected} className="hidden" />

            <Modal isOpen={isSourceChoiceModalOpen} onClose={() => setIsSourceChoiceModalOpen(false)} title="اختر مصدر الصورة" size="sm">
                <div className="p-4 flex flex-col gap-4">
                    <Button onClick={() => { setIsSourceChoiceModalOpen(false); setIsCameraOpen(true); }} className="w-full py-4 text-lg justify-center" variant="secondary" leftIcon={<CameraIcon className="w-6 h-6"/>}>
                        من الكاميرا
                    </Button>
                    <Button onClick={() => { setIsSourceChoiceModalOpen(false); fileInputRef.current?.click(); }} className="w-full py-4 text-lg justify-center" variant="secondary" leftIcon={<UploadIcon className="w-6 h-6"/>}>
                        من الجهاز
                    </Button>
                </div>
            </Modal>
            
            <DocumentScannerModal 
                isOpen={isScannerOpen} 
                onClose={() => setIsScannerOpen(false)} 
                imageFile={scannerFile} 
                onConfirm={handleScannerConfirm} 
                forceFilter={currentUploadType === 'internal_draft' ? 'bw' : undefined}
            />
            
            <CameraPage 
                isOpen={isCameraOpen} 
                onClose={() => setIsCameraOpen(false)} 
                onCapture={handleCameraCapture} 
            />

            <Modal isOpen={!!previewImage} onClose={() => setPreviewImage(null)} title="معاينة الصورة" size="4xl">
                <div className="flex justify-center items-center bg-black/90 p-4 rounded-lg">
                    {previewImage && (
                        <img src={previewImage} alt="Preview" className="max-w-full max-h-[80vh] object-contain" />
                    )}
                </div>
                <div className="flex justify-end pt-4">
                    <Button variant="secondary" onClick={() => setPreviewImage(null)}>إغلاق</Button>
                </div>
            </Modal>
            <Modal isOpen={isDeleteModalOpen} onClose={() => setIsDeleteModalOpen(false)} title="تأكيد الحذف" size="sm">
                <div className="p-4">
                    {deleteTargetFile?.type === 'internal_draft' ? (
                        <div className="space-y-4">
                            <p className="text-slate-600 dark:text-slate-300">يرجى إدخال كلمة المرور لتأكيد الحذف.</p>
                            <div>
                                <label className="block text-xs font-bold text-slate-500 mb-1">كلمة المرور</label>
                                <input 
                                    type="text" 
                                    value={deletePassword} 
                                    onChange={(e) => {
                                        setDeletePassword(e.target.value);
                                        setDeleteError('');
                                    }}
                                    className="w-full p-2 border rounded-lg bg-slate-50 dark:bg-slate-900 dark:border-slate-600 focus:ring-2 focus:ring-red-500 outline-none"
                                    placeholder="أدخل كلمة المرور"
                                />
                                {deleteError && <p className="text-red-500 text-xs mt-1">{deleteError}</p>}
                            </div>
                            <div className="flex gap-2 justify-end pt-2">
                                <Button variant="secondary" onClick={() => setIsDeleteModalOpen(false)}>إلغاء</Button>
                                <Button variant="danger" onClick={confirmDelete}>حذف المسودة</Button>
                            </div>
                        </div>
                    ) : (
                        <div className="space-y-4">
                            <p className="text-slate-600 dark:text-slate-300">هل أنت متأكد من حذف هذه الصفحة من الأرشيف؟ لا يمكن التراجع عن هذا الإجراء.</p>
                            <div className="flex gap-2 justify-end pt-2">
                                <Button variant="secondary" onClick={() => setIsDeleteModalOpen(false)}>إلغاء</Button>
                                <Button variant="danger" onClick={confirmDelete}>تأكيد الحذف</Button>
                            </div>
                        </div>
                    )}
                </div>
            </Modal>
            
            {/* Left Desktop Floating Stack (Price, Report Ready Notification & Old Report Ghost Stamp - hidden in Print & PDF) */}
            <div className="no-print print:hidden fixed top-24 left-8 bottom-24 z-[60] hidden lg:flex flex-col items-center gap-3 pointer-events-none select-none">
                {(() => {
                    const pType = originalRequest?.payment_type;
                    let cardBg = "bg-white/95 dark:bg-slate-800/95 border-slate-200/50 dark:border-slate-700/50 text-slate-800 dark:text-slate-100";
                    let priceColor = "text-blue-600 dark:text-blue-400";
                    let badgeStyle = "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-700/50 dark:text-slate-300 dark:border-slate-600/50";
                    let iconColor = "text-slate-400 dark:text-slate-500";
                    let dividerColor = "via-slate-200 dark:via-slate-700";
                    let subBadgeStyle = "bg-slate-100 dark:bg-slate-700/50 text-slate-500 dark:text-slate-400";
                    
                    if (pType === 'نقدي') {
                        cardBg = "bg-emerald-50/95 dark:bg-emerald-950/80 border-emerald-200 dark:border-emerald-800/50 text-emerald-900 dark:text-emerald-100";
                        priceColor = "text-emerald-600 dark:text-emerald-400";
                        badgeStyle = "bg-emerald-600 text-white border-emerald-500";
                        iconColor = "text-emerald-500/80 dark:text-emerald-400/80";
                        dividerColor = "via-emerald-200/70 dark:via-emerald-800/50";
                        subBadgeStyle = "bg-emerald-100/80 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300";
                    } else if (pType === 'تحويل') {
                        cardBg = "bg-amber-50/95 dark:bg-amber-950/80 border-amber-200 dark:border-amber-800/50 text-amber-900 dark:text-amber-100";
                        priceColor = "text-amber-600 dark:text-amber-400";
                        badgeStyle = "bg-amber-600 text-white border-amber-500";
                        iconColor = "text-amber-500/80 dark:text-amber-400/80";
                        dividerColor = "via-amber-200/70 dark:via-amber-800/50";
                        subBadgeStyle = "bg-amber-100/80 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300";
                    } else if (pType === 'بطاقة') {
                        cardBg = "bg-blue-50/95 dark:bg-blue-950/80 border-blue-200 dark:border-blue-800/50 text-blue-900 dark:text-blue-100";
                        priceColor = "text-blue-600 dark:text-blue-400";
                        badgeStyle = "bg-blue-600 text-white border-blue-500";
                        iconColor = "text-blue-500/80 dark:text-blue-400/80";
                        dividerColor = "via-blue-200/70 dark:via-blue-800/50";
                        subBadgeStyle = "bg-blue-100/80 dark:bg-blue-900/40 text-blue-800 dark:text-blue-300";
                    } else if (pType === 'غير مدفوع') {
                        cardBg = "bg-rose-50/95 dark:bg-rose-950/80 border-rose-200 dark:border-rose-800/50 text-rose-900 dark:text-rose-100";
                        priceColor = "text-rose-600 dark:text-rose-400";
                        badgeStyle = "bg-rose-600 text-white border-rose-500";
                        iconColor = "text-rose-500/80 dark:text-rose-400/80";
                        dividerColor = "via-rose-200/70 dark:via-rose-800/50";
                        subBadgeStyle = "bg-rose-100/80 dark:bg-rose-900/40 text-rose-800 dark:text-rose-300";
                    } else if (pType === PaymentType.Split || (pType as string) === 'نقدي - بطاقة') {
                        cardBg = "bg-violet-50/95 dark:bg-violet-950/80 border-violet-200 dark:border-violet-800/50 text-violet-900 dark:text-violet-100";
                        priceColor = "text-violet-600 dark:text-violet-400";
                        badgeStyle = "bg-violet-600 text-white border-violet-500";
                        iconColor = "text-violet-500/80 dark:text-violet-400/80";
                        dividerColor = "via-violet-200/70 dark:via-violet-800/50";
                        subBadgeStyle = "bg-violet-100/80 dark:bg-violet-900/40 text-violet-800 dark:text-violet-300";
                    }
                    
                    return (
                        <AnimatePresence>
                            <motion.div 
                                initial={{ opacity: 0, x: -50 }}
                                animate={{ opacity: 1, x: 0 }}
                                transition={{ duration: 0.6, ease: "easeOut" }}
                                className={`pointer-events-auto flex flex-col items-center gap-2 p-5 backdrop-blur-md rounded-2xl shadow-2xl border hover:scale-105 transition-all duration-300 ${cardBg}`}
                            >
                                <div className={`flex items-center gap-2 ${iconColor}`}>
                                    <Icon name="car" className="w-4 h-4" />
                                    <span className="text-[10px] font-black uppercase tracking-widest">سعر الطلب</span>
                                </div>
                                <div className="flex flex-col items-center gap-1">
                                    <div className="flex items-baseline gap-1.5">
                                        <span className={`text-4xl font-black drop-shadow-sm ${priceColor}`}>
                                            {originalRequest?.price || 0}
                                        </span>
                                        <span className="text-sm font-black opacity-80">ر.س</span>
                                    </div>
                                    {pType && (
                                        <div className={`text-[10px] font-bold px-3 py-1 rounded-full border shadow-sm ${badgeStyle}`}>
                                            {pType === 'غير مدفوع' ? 'آجل' : 
                                             pType === 'بطاقة' ? 'شبكة' : pType}
                                        </div>
                                    )}
                                </div>
                                <div className={`w-full h-px bg-gradient-to-r from-transparent to-transparent my-1 ${dividerColor}`} />
                                <div className="flex flex-col items-center gap-1">
                                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${subBadgeStyle}`}>
                                        {inspectionType?.name || 'فحص فني'}
                                    </span>
                                    <div className="flex items-center gap-1 text-[9px] opacity-75">
                                        <Icon name="history" className="w-3 h-3" />
                                        <span>رقم الطلب: {originalRequest?.request_number}</span>
                                    </div>
                                </div>
                            </motion.div>
                        </AnimatePresence>
                    );
                })()}
                
                {/* Desktop Floating Report Ready Notification Card */}
                {whatsappApiStatus === 'connected' && (
                    <AnimatePresence>
                        <motion.div 
                            initial={{ opacity: 0, x: -50 }}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ duration: 0.6, ease: "easeOut", delay: 0.1 }}
                            className="pointer-events-auto flex flex-col items-center gap-2.5 p-4 bg-white/95 dark:bg-slate-800/95 backdrop-blur-md rounded-2xl shadow-2xl border border-slate-200/50 dark:border-slate-700/50 hover:scale-105 transition-transform w-[160px]"
                        >
                            <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-bold">
                                <WhatsappIcon className="w-4 h-4 text-emerald-500" />
                                <span className="text-[10px] font-black uppercase tracking-widest text-emerald-600 dark:text-emerald-400">إشعار جاهزية</span>
                            </div>
                            
                            <button 
                                onClick={handleSendReportReadyNotification}
                                disabled={isSendingWhatsApp || sentCount >= 2 || originalRequest?.status === RequestStatus.COMPLETE || client?.phone === '0000000000'}
                                className="bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 disabled:text-slate-500 disabled:shadow-none text-white text-xs font-bold py-2 px-3 rounded-xl w-full flex items-center justify-center gap-1 shadow-md shadow-emerald-500/20 active:scale-95 transition-all text-center leading-tight cursor-pointer disabled:cursor-not-allowed"
                            >
                                {isSendingWhatsApp ? 'جاري الإرسال...' : originalRequest?.status === RequestStatus.COMPLETE ? 'الطلب مكتمل' : client?.phone === '0000000000' ? 'رقم غير صالح' : sentCount >= 2 ? 'مكتمل (مرتان)' : 'إرسال الإشعار'}
                            </button>
                            
                            <div className="w-full h-px bg-gradient-to-r from-transparent via-slate-200 dark:via-slate-700 to-transparent my-0.5" />
                            
                            <div className="flex flex-col items-center gap-0.5 text-center">
                                <span className={`text-[9.5px] font-bold px-2 py-0.5 rounded-full ${
                                    sentCount === 2 ? 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-400' :
                                    sentCount === 1 ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400' :
                                    'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                }`}>
                                    {sentCount === 0 ? 'بانتظار الإرسال (0/2)' : 
                                     sentCount === 1 ? 'أرسل مرة (1/2)' : 
                                     'أرسل مرتين (2/2)'}
                                </span>
                            </div>
                        </motion.div>
                    </AnimatePresence>
                )}

                {/* Subtle Old Report Stamp Below Left Cards (Extra-Wide Monitors, Preview Only) */}
                {oldReportInfo && (
                    <div className="hidden 2xl:flex mt-2 pointer-events-none select-none">
                        <div className={`px-5 py-3 rounded-2xl border-4 border-dashed transform rotate-6 opacity-55 text-center backdrop-blur-[2px] ${
                            oldReportInfo.isSevere
                                ? 'bg-red-50/50 dark:bg-red-950/30 border-red-500 text-red-600 dark:text-red-400'
                                : 'bg-amber-50/50 dark:bg-amber-950/30 border-amber-600 text-amber-700 dark:text-amber-400'
                        }`}>
                            <p className="text-base font-black tracking-wider">تقرير قديم</p>
                            <p dir="ltr" className="text-sm font-black font-mono mt-0.5">{oldReportInfo.formattedDate}</p>
                            <p className="text-xs font-bold mt-0.5">{oldReportInfo.ageText}</p>
                        </div>
                    </div>
                )}
            </div>
            
            {/* Right Desktop Floating Stack (Technicians Card + Old Report Watermark Stamp Below It - hidden in Print & PDF) */}
            <div className="no-print print:hidden fixed top-24 right-8 bottom-6 z-[60] hidden lg:flex flex-col items-end gap-4 pointer-events-none select-none">
                <AnimatePresence>
                    <motion.div 
                        initial={{ opacity: 0, x: 50 }}
                        animate={{ opacity: 1, x: 0 }}
                        transition={{ duration: 0.6, ease: "easeOut", delay: 0.1 }}
                        className="pointer-events-auto flex flex-col gap-2 p-4 bg-white/95 dark:bg-slate-800/95 backdrop-blur-md rounded-2xl shadow-2xl border border-slate-200/50 dark:border-slate-700/50 hover:scale-105 transition-transform w-full max-w-[280px]"
                    >
                        <div className="flex items-center justify-between mb-1 pb-2 border-b border-slate-100 dark:border-slate-700">
                            <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                                <UserCircleIcon className="w-4 h-4" />
                                <span className="text-xs font-black uppercase tracking-widest">فريق العمل</span>
                            </div>
                            {originalRequest?.status !== RequestStatus.COMPLETE && (
                                <button onClick={() => setIsTechnicianModalOpen(true)} className="p-1.5 hover:bg-blue-50 dark:hover:bg-blue-900/30 rounded-lg text-blue-600 transition-colors" title="إدارة الفنيين">
                                    <Icon name="plus" className="w-4 h-4" />
                                </button>
                            )}
                        </div>
                        
                        <div className="flex flex-col gap-2 max-h-[35vh] overflow-y-auto w-full custom-scrollbar pe-1">
                            {assignedTechsGrouped.length > 0 ? (
                                assignedTechsGrouped.map((group, idx) => (
                                    <div key={idx} className={`${group.style.bg} rounded-lg p-2 border ${group.style.border}`}>
                                        <div className={`text-[10px] font-bold ${group.style.muted} mb-1`}>{group.categoryName}</div>
                                        <div className={`text-xs font-semibold ${group.style.text} leading-relaxed`}>
                                            {group.names.join('، ')}
                                        </div>
                                    </div>
                                ))
                            ) : (
                                <div className="text-xs text-center text-slate-400 py-4 font-medium bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-dashed border-slate-200 dark:border-slate-700">لم يتم تعيين فنيين</div>
                            )}
                        </div>
                    </motion.div>
                </AnimatePresence>

                {/* Prominent Side Watermark Stamp Below Technicians Card (Preview Only - Strictly Hidden in Print & PDF) */}
                {oldReportInfo && (
                    <div className="pointer-events-auto select-none">
                        {isOldReportStampCollapsed ? (
                            <button
                                type="button"
                                onClick={() => setIsOldReportStampCollapsed(false)}
                                className={`flex items-center gap-2 px-3 py-2.5 rounded-2xl shadow-xl border-2 border-dashed font-black text-xs transition-all hover:scale-105 cursor-pointer ${
                                    oldReportInfo.isSevere
                                        ? 'bg-red-50/95 dark:bg-red-950/90 border-red-500 text-red-700 dark:text-red-200'
                                        : 'bg-amber-50/95 dark:bg-amber-950/90 border-amber-500 text-amber-800 dark:text-amber-200'
                                }`}
                                title="إظهار علامة التقرير القديم"
                            >
                                <span className={`w-2.5 h-2.5 rounded-full animate-pulse ${oldReportInfo.isSevere ? 'bg-red-500' : 'bg-amber-500'}`} />
                                <span>تقرير قديم ({oldReportInfo.formattedDate})</span>
                            </button>
                        ) : (
                            <div
                                className={`relative w-48 xl:w-52 p-3.5 rounded-2xl border-[3px] border-dashed shadow-2xl backdrop-blur-sm transform -rotate-3 hover:rotate-0 transition-all duration-300 ${
                                    oldReportInfo.isSevere
                                        ? 'bg-red-50/90 dark:bg-red-950/85 border-red-500/85 text-red-800 dark:text-red-100 ring-4 ring-red-500/15'
                                        : 'bg-amber-50/90 dark:bg-amber-950/85 border-amber-500/85 text-amber-900 dark:text-amber-100 ring-4 ring-amber-500/15'
                                }`}
                            >
                                <button
                                    type="button"
                                    onClick={() => setIsOldReportStampCollapsed(true)}
                                    className="absolute -top-2.5 -left-2.5 w-6 h-6 rounded-full bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 text-slate-500 hover:text-slate-800 dark:hover:text-white shadow-md flex items-center justify-center text-xs font-bold cursor-pointer"
                                    title="تصغير العلامة"
                                >
                                    ×
                                </button>

                                <div className="flex flex-col items-center text-center gap-2">
                                    <div className={`flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-black tracking-wide ${
                                        oldReportInfo.isSevere
                                            ? 'bg-red-600 text-white'
                                            : 'bg-amber-500 text-white'
                                    }`}>
                                        <span className="w-2 h-2 rounded-full bg-white animate-ping" />
                                        <span>تقرير قديم</span>
                                    </div>

                                    <div className={`p-2 rounded-full ${
                                        oldReportInfo.isSevere
                                            ? 'bg-red-100 dark:bg-red-900/50 text-red-600 dark:text-red-300'
                                            : 'bg-amber-100 dark:bg-amber-900/50 text-amber-600 dark:text-amber-300'
                                    }`}>
                                        <CalendarClockIcon className="w-7 h-7" />
                                    </div>

                                    <div className="space-y-1 w-full">
                                        <p className="text-sm font-black leading-snug">
                                            {oldReportInfo.ageText}
                                        </p>
                                        <p className="text-[11px] font-bold opacity-80">
                                            ({oldReportInfo.diffDays} يوم مضت)
                                        </p>
                                    </div>

                                    <div className={`w-full py-1.5 px-2 rounded-xl border text-center ${
                                        oldReportInfo.isSevere
                                            ? 'bg-white/80 dark:bg-red-900/40 border-red-300 dark:border-red-700'
                                            : 'bg-white/80 dark:bg-amber-900/40 border-amber-300 dark:border-amber-700'
                                    }`}>
                                        <span className="block text-[10px] font-bold opacity-75">تاريخ إنشاء الطلب</span>
                                        <span dir="ltr" className="block text-sm font-black font-mono tracking-wider mt-0.5">
                                            {oldReportInfo.formattedDate}
                                        </span>
                                    </div>

                                    <span className="text-[9px] font-bold opacity-70 leading-tight">
                                        للمعاينة فقط • لا يظهر في الطباعة أو PDF
                                    </span>
                                </div>
                            </div>
                        )}
                    </div>
                )}
            </div>
            
            <TechnicianSelectionModal 
                isOpen={isTechnicianModalOpen} 
                onClose={() => setIsTechnicianModalOpen(false)} 
                request={originalRequest} 
                categoryId="ALL" 
                categoryName="تعيين الفنيين" 
                onSaveSuccess={(updatedAssignments) => {
                    setDirectRequest(prev => {
                        if (!prev) return prev;
                        return {
                            ...prev,
                            technician_assignments: updatedAssignments
                        };
                    });
                    setTranslatedRequest(prev => {
                        if (!prev) return prev;
                        return {
                            ...prev,
                            technician_assignments: updatedAssignments
                        };
                    });
                    if (originalRequest?.id) {
                        fetchAndUpdateSingleRequest(originalRequest.id);
                    }
                }}
            />

            <WhatsAppRecipientModal
                isOpen={isWhatsAppRecipientModalOpen}
                onClose={() => setIsWhatsAppRecipientModalOpen(false)}
                client={client}
                employees={employees}
                technicians={technicians}
                onSelect={handleSendWhatsAppToRecipient}
            />
        </div>
    );
};

export default PrintReport;
