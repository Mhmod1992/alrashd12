
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useAppContext } from '../context/AppContext';
import { InspectionRequest, RequestStatus, StructuredFinding, Note, PaymentType, ActivityLog, Settings, PredefinedFinding, VoiceMemo, ReportStamp, HighlightColor, CustomFindingCategory, Page } from '../types';

import Icon from '../components/Icon';
import Modal from '../components/Modal';
import RefreshCwIcon from '../components/icons/RefreshCwIcon';
import Button from '../components/Button';
import SearchIcon from '../components/icons/SearchIcon';
import Drawer from '../components/Drawer';
import MoreVerticalIcon from '../components/icons/MoreVerticalIcon';
import { uuidv4, estimateObjectSize, formatBytes } from '../lib/utils';
import ImageGallery from '../components/ImageGallery';
import ChevronDownIcon from '../components/icons/ChevronDownIcon';
import { GoogleGenAI, Type } from "@google/genai";
import FindingCard from '../components/FindingCard';
import MicrophoneIcon from '../components/icons/MicrophoneIcon';

import CarIcon from '../components/icons/CarIcon';
import ReviewModeModal, { ReviewItem } from '../components/ReviewModeModal';
import EyeIcon from '../components/icons/EyeIcon';
import LockIcon from '../components/icons/LockIcon';
import TechnicianSelectionModal from '../components/TechnicianSelectionModal';
import UserCircleIcon from '../components/icons/UserCircleIcon';
import XIcon from '../components/icons/XIcon';
import CheckCircleIcon from '../components/icons/CheckCircleIcon';
import AlertTriangleIcon from '../components/icons/AlertTriangleIcon';
import WifiOffIcon from '../components/icons/WifiOffIcon';
import ClipboardListIcon from '../components/icons/ClipboardListIcon';
import WhatsappIcon from '../components/icons/WhatsappIcon';
import TrashIcon from '../components/icons/TrashIcon';
import { Equal, ArrowUp, ArrowDown, FolderInput, ArrowLeft, ArrowUpDown, Check, X } from 'lucide-react';


// Imported Components (Refactored)
import AudioPlayer from '../components/AudioPlayer';
import StatusIndicator from '../components/StatusIndicator';
import MiniPlateDisplay from '../components/MiniPlateDisplay';
import { StickyNoteInput } from '../components/StickyNoteInput';
import TodayRequestsDrawer from '../components/TodayRequestsDrawer';
import CurrentRequestDrawer from '../components/CurrentRequestDrawer';

// FillRequest Components

import FindingSearchSelect from './FillRequest/components/FindingSearchSelect';
import BatchFindingEntry from './FillRequest/components/BatchFindingEntry';
import FillRequestHeader from './FillRequest/components/FillRequestHeader';

// FillRequest Constants
import { highlightColors } from './FillRequest/constants';

// FillRequest Utils
import { formatLogDetails, getActionIcon, groupLogsByDate, formatLogTimestamp } from './FillRequest/utils/activityLog';
import { supabase } from '../lib/supabaseClient';
import { clean, cleanCategoryNotes, cleanVoiceMemos, updateStatusToError, cleanDataForComparison, updateItemsAfterSave } from './FillRequest/utils/helpers';


export const FillRequest: React.FC = () => {
    const {
        authUser, selectedRequestId, requests, searchedRequests, clients, cars, carMakes,
        carModels, inspectionTypes, setPage, setSettingsPage, predefinedFindings, customFindingCategories,
        setSelectedRequestId, updateRequest, addNotification, uploadImage,
        deleteImage, can, settings, goBack, showConfirmModal, createActivityLog,
        fetchRequestTabContent, fetchFullRequestForSave, setIsFocusMode,
        hasUnsavedChanges, setHasUnsavedChanges, unreadMessagesCount, setIsMailboxOpen, technicians, employees,
        fetchAndUpdateSingleRequest, sendWhatsAppMessage, whatsappApiStatus,
        setRequests, setSearchedRequests
    } = useAppContext();

    const focusRingClass = `focus:ring-${settings.design === 'classic' ? 'teal' : settings.design === 'glass' ? 'indigo' : 'blue'}-500`;
    const themeColor = settings.design === 'classic' ? 'teal' : settings.design === 'glass' ? 'indigo' : 'blue';

    const [sessionEgress, setSessionEgress] = useState(0);
    const [isLoadingTab, setIsLoadingTab] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const [isInfoModalOpen, setIsInfoModalOpen] = useState(false);
    const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
    const [isReviewPromptModalOpen, setIsReviewPromptModalOpen] = useState(false);
    const [isCompleting, setIsCompleting] = useState(false);
    const [isProcessingWhatsApp, setIsProcessingWhatsApp] = useState(false);
    const [printSaveModalState, setPrintSaveModalState] = useState<'idle' | 'saving' | 'error'>('idle');
    const [printSaveError, setPrintSaveError] = useState<string | null>(null);
    const isPreparingPrintRef = useRef(false);


    // UI state
    const [isTechnicianModalOpen, setIsTechnicianModalOpen] = useState(false);
    const [technicianModalTarget, setTechnicianModalTarget] = useState<{ id: string, name: string } | null>(null);
    const [colorPickerOpenFor, setColorPickerOpenFor] = useState<string | null>(null);
    const colorPickerRef = useRef<HTMLDivElement>(null);
    const [multiSelectMode, setMultiSelectMode] = useState<Record<string, boolean>>({}); // key: 'general' or categoryId
    const [moveMode, setMoveMode] = useState<Record<string, boolean>>({}); // key: 'general' or categoryId
    const [selectedMoveTargetCategory, setSelectedMoveTargetCategory] = useState<Record<string, string>>({});
    const [reorderMode, setReorderMode] = useState<Record<string, boolean>>({});
    const [reorderBackup, setReorderBackup] = useState<Record<string, Note[]>>({});
    const [selectedNoteIds, setSelectedNoteIds] = useState<Record<string, Set<string>>>({}); // key: 'general' or categoryId
    const [activeTransferNoteId, setActiveTransferNoteId] = useState<string | null>(null);
    const [isBulkMoveDropdownOpen, setIsBulkMoveDropdownOpen] = useState(false);
    const [draggedNoteInfo, setDraggedNoteInfo] = useState<{ id: string; categoryId: string | 'general'; index: number } | null>(null);
    const [dragOverTarget, setDragOverTarget] = useState<{ categoryId: string | 'general'; index: number } | null>(null);
    const bulkMoveDropdownRef = useRef<HTMLDivElement>(null);
    const [isInitialDataLoaded, setIsInitialDataLoaded] = useState(false);

    // View Modes
    const [findingsViewMode, setFindingsViewMode] = useState<'grid' | 'list'>('grid');
    const [isGroupedView, setIsGroupedView] = useState(true);
    const [isColumnsView, setIsColumnsView] = useState(false);
    const [isFloatingInfoVisible, setIsFloatingInfoVisible] = useState(true);
    const [isTodayRequestsDrawerOpen, setIsTodayRequestsDrawerOpen] = useState(false);
    // Main Accordion Control
    const [isFindingsSectionOpen, setIsFindingsSectionOpen] = useState(true);

    // Ref to track mounted state for async operations
    const isMounted = useRef(true);
    // Ref to track last user interaction time (prevents sync wars)
    const lastInteractionRef = useRef<number>(0);
    const isClearingLogsRef = useRef<boolean>(false);

    // Refs for new layout
    const contentRef = useRef<HTMLDivElement>(null);
    const footerRef = useRef<HTMLDivElement>(null);
    const [footerHeight, setFooterHeight] = useState(0);
    const [showScrollTop, setShowScrollTop] = useState(false);


    // Activity Log Filter
    const [activityLogFilter, setActivityLogFilter] = useState<string>('all');
    const [activityLogCategoryFilter, setActivityLogCategoryFilter] = useState<string>('all');
    const [activityLogSearch, setActivityLogSearch] = useState<string>('');

    const scrollToTop = () => {
        if (contentRef.current) {
            contentRef.current.scrollTo({
                top: 0,
                behavior: 'smooth',
            });
        }
    };

    // Scroll Event Listener
    const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
        const scrollTop = e.currentTarget.scrollTop;
        setShowScrollTop(scrollTop > 300);
    };

    useEffect(() => {
        isMounted.current = true;
        setIsFocusMode(true);
        // Reset loading lock when we switch requests
        setIsInitialDataLoaded(false);
        setLoadedTabs(new Set());

        return () => {
            if (debounceTimeoutRef.current) {
                clearTimeout(debounceTimeoutRef.current);
                debounceTimeoutRef.current = null;
            }
            const snapshotRequest = latestRequestRef.current;
            const hasPendingDeletes =
                Array.from(pendingNoteDeletesRef.current.values()).some(d => !d.saved) ||
                Array.from(pendingFindingDeletesRef.current.values()).some(d => !d.saved);
            const hasPendingToFlush =
                hasUnsavedChangesRef.current ||
                pendingNoteUpsertsRef.current.size > 0 ||
                pendingFindingUpsertsRef.current.size > 0 ||
                hasPendingDeletes ||
                dirtyReorderSectionRef.current !== null;

            if (hasPendingToFlush && snapshotRequest && isInitialDataLoadedRef.current && performSaveRef.current) {
                const clonedCatNotes: Record<string, Note[]> = {};
                Object.keys(inspectionDataRef.current.categoryNotes || {}).forEach(k => {
                    clonedCatNotes[k] = [...(inspectionDataRef.current.categoryNotes[k] || [])];
                });
                const flushState = {
                    request: snapshotRequest,
                    generalNotes: [...(inspectionDataRef.current.generalNotes || [])],
                    categoryNotes: clonedCatNotes,
                    structuredFindings: [...(inspectionDataRef.current.structuredFindings || [])],
                    voiceMemos: { ...(inspectionDataRef.current.voiceMemos || {}) },
                    activityLog: [...(inspectionDataRef.current.activityLog || [])],
                    pendingNoteUpserts: new Map(pendingNoteUpsertsRef.current),
                    pendingNoteDeletes: new Set(pendingNoteDeletesRef.current.keys()),
                    pendingFindingUpserts: new Map(pendingFindingUpsertsRef.current),
                    pendingFindingDeletes: new Set(pendingFindingDeletesRef.current.keys()),
                    reorderSection: dirtyReorderSectionRef.current,
                    loadedTabs: new Set(loadedTabsRef.current),
                    hasActivePeers: activePeersOnRequestRef.current.size > 0
                };
                performSaveRef.current(false, undefined, { skipStateUpdate: true, flushState }).catch((err: any) => {
                    console.error('Flush save on unmount/switch failed:', err);
                });
            }
            isMounted.current = false;
            setIsFocusMode(false);
            setHasUnsavedChanges(false);
            hasUnsavedChangesRef.current = false;
            if (syncDelayTimeoutRef.current) clearTimeout(syncDelayTimeoutRef.current);
            recentlyAddedNoteIdsRef.current.clear();
            deletedNoteIdsRef.current.clear();
            recentlyAddedFindingIdsRef.current.clear();
            deletedFindingIdsRef.current.clear();
            pendingNoteUpsertsRef.current.clear();
            pendingNoteDeletesRef.current.clear();
            pendingFindingUpsertsRef.current.clear();
            pendingFindingDeletesRef.current.clear();
            dirtyReorderSectionRef.current = null;
            activePeersOnRequestRef.current.clear();
            setActivePeersOnRequest([]);
        };
    }, [selectedRequestId, setIsFocusMode, setHasUnsavedChanges]);

    // Resize Observer for dynamic footer height
    useEffect(() => {
        const footerEl = footerRef.current;
        if (!footerEl) return;

        const observer = new ResizeObserver(entries => {
            for (let entry of entries) {
                setFooterHeight(entry.contentRect.height);
            }
        });

        observer.observe(footerEl);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            const targetElement = event.target as HTMLElement;
            if (colorPickerRef.current && !colorPickerRef.current.contains(event.target as Node)) {
                if (!targetElement.closest('.color-picker-trigger')) {
                    setColorPickerOpenFor(null);
                }
            }
            if (bulkMoveDropdownRef.current && !bulkMoveDropdownRef.current.contains(event.target as Node)) {
                if (!targetElement.closest('.bulk-move-container') && !targetElement.closest('.bulk-move-dropdown-container')) {
                    setIsBulkMoveDropdownOpen(false);
                }
            }
            if (!targetElement.closest('.note-transfer-container')) {
                setActiveTransferNoteId(null);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, []);

    const trackDataTransfer = useCallback((size: number) => {
        setSessionEgress(prev => prev + size);
    }, []);

    const [isFetchingRequest, setIsFetchingRequest] = useState(true);
    const fetchAttemptedRef = useRef<string | null>(null);

    const request = useMemo(() => {
        return requests.find(r => r.id === selectedRequestId) || searchedRequests?.find(r => r.id === selectedRequestId);
    }, [requests, searchedRequests, selectedRequestId]);


    // LOCKED STATE CHECK
    const isLockedByStatus = request?.status === RequestStatus.COMPLETE;

    const [generalNotes, setGeneralNotes] = useState<Note[]>([]);
    const [structuredFindings, setStructuredFindings] = useState<StructuredFinding[]>([]);
    const [categoryNotes, setCategoryNotes] = useState<Record<string, Note[]>>({});
    const [voiceMemos, setVoiceMemos] = useState<Record<string, VoiceMemo[]>>({});
    const [activityLog, setActivityLog] = useState<ActivityLog[]>([]);
    const [fieldTestedCategories, setFieldTestedCategories] = useState<Record<string, string | boolean>>({});

    const [isFindingModalOpen, setIsFindingModalOpen] = useState(false);
    const [findingSearchTerm, setFindingSearchTerm] = useState('');
    const [selectedFindingsInModal, setSelectedFindingsInModal] = useState<Set<string>>(new Set());

    const [isEditNoteModalOpen, setIsEditNoteModalOpen] = useState(false);
    const [editingNote, setEditingNote] = useState<{ note: Note; categoryId: string | 'general' } | null>(null);
    const [modalNoteData, setModalNoteData] = useState<{ text: string; image: string | null; highlightColor: HighlightColor | null; targetCategoryId?: string | 'general'; stage?: 'workshop' | 'field' }>({ text: '', image: null, highlightColor: null, targetCategoryId: 'general', stage: 'workshop' });
    const [activeNoteStage, setActiveNoteStage] = useState<'workshop' | 'field'>('workshop');
    const [modalNoteFile, setModalNoteFile] = useState<File | null>(null);
    const [isPreviewModalOpen, setIsPreviewModalOpen] = useState(false);
    const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

    const [isActivityDrawerOpen, setIsActivityDrawerOpen] = useState(false);
    const [isCompletionToggled, setIsCompletionToggled] = useState(false);

    const [deletingNoteIds, setDeletingNoteIds] = useState<Set<string>>(new Set());
    const [deletingFindingIds, setDeletingFindingIds] = useState<Set<string>>(new Set());

    const [activeFindingGroup, setActiveFindingGroup] = useState<string | null>(null);
    const [categorySubTab, setCategorySubTab] = useState<'main' | 'voice'>('main');
    const [lastMovedNoteId, setLastMovedNoteId] = useState<string | null>(null);
    const [lastMoveDirection, setLastMoveDirection] = useState<'up' | 'down' | null>(null);

    const visibleGeneralNotes = useMemo(() => {
        return generalNotes.filter(n => n.text !== '__HANDWRITTEN_REPORT_TRUE__');
    }, [generalNotes]);

    const isHandwrittenChecked = useMemo(() => {
        return generalNotes.some(n => n.text === '__HANDWRITTEN_REPORT_TRUE__');
    }, [generalNotes]);

    const isLocked = isLockedByStatus || isHandwrittenChecked;

    const handleToggleHandwritten = async (checked: boolean) => {
        if (!request || isLockedByStatus) return;
        if (checked) {
            if (!generalNotes.some(n => n.text === '__HANDWRITTEN_REPORT_TRUE__')) {
                const newNote: Note = {
                    id: 'sys-handwritten-' + Date.now(),
                    text: '__HANDWRITTEN_REPORT_TRUE__',
                    authorId: authUser?.id || 'sys',
                    authorName: authUser?.name || 'System',
                    status: 'saved'
                };
                const updatedNotes = [...generalNotes, newNote];
                
                const newLog = createActivityLog('تفعيل التقرير اليدوي', 'تم تفعيل خيار تقديم التقرير كتابة يدوية (مسودة ورقية)');
                const newActivityLog = newLog ? [newLog, ...activityLog] : activityLog;

                const updatedRequest: Partial<InspectionRequest> & { id: string } = {
                    id: request.id,
                    general_notes: updatedNotes,
                    activity_log: newActivityLog,
                    updated_at: new Date().toISOString()
                };

                try {
                    trackDataTransfer(estimateObjectSize(updatedRequest));
                    await updateRequest(updatedRequest);
                    inspectionDataRef.current.generalNotes = updatedNotes;
                    inspectionDataRef.current.activityLog = newActivityLog;
                    if (isMounted.current) {
                        setGeneralNotes(updatedNotes);
                        setActivityLog(newActivityLog);
                    }
                    addNotification({ title: 'نجاح', message: 'تم تفعيل تسليم التقرير كتابة يدوية، وتم قفل نموذج الكتابة.', type: 'success' });
                } catch (err) {
                    console.error('Failed to toggle handwritten status:', err);
                    addNotification({ title: 'خطأ', message: 'فشل تفعيل التقرير اليدوي.', type: 'error' });
                }
            }
        } else {
            const removedIds = generalNotes.filter(n => n.text === '__HANDWRITTEN_REPORT_TRUE__').map(n => n.id);
            const updatedNotes = generalNotes.filter(n => n.text !== '__HANDWRITTEN_REPORT_TRUE__');
            
            const newLog = createActivityLog('إلغاء التقرير اليدوي', 'تم إلغاء خيار التقرير اليدوي وإعادة تفعيل نموذج الكتابة الإلكتروني');
            const newActivityLog = newLog ? [newLog, ...activityLog] : activityLog;

            const updatedRequest: Partial<InspectionRequest> & { id: string } = {
                id: request.id,
                general_notes: updatedNotes,
                activity_log: newActivityLog,
                updated_at: new Date().toISOString()
            };

            try {
                removedIds.forEach(id => {
                    pendingNoteDeletesRef.current.set(id, { ts: Date.now(), saved: true, savedAt: Date.now() });
                    deletedNoteIdsRef.current.set(id, Date.now());
                });
                trackDataTransfer(estimateObjectSize(updatedRequest));
                await updateRequest(updatedRequest);
                inspectionDataRef.current.generalNotes = updatedNotes;
                inspectionDataRef.current.activityLog = newActivityLog;
                if (isMounted.current) {
                    setGeneralNotes(updatedNotes);
                    setActivityLog(newActivityLog);
                }
                addNotification({ title: 'نجاح', message: 'تم إلغاء التقرير اليدوي، وتمت إتاحة الكتابة في النموذج مجدداً.', type: 'success' });
            } catch (err) {
                console.error('Failed to untoggle handwritten status:', err);
                addNotification({ title: 'خطأ', message: 'فشل إلغاء التقرير اليدوي.', type: 'error' });
            }
        }
    };

    const inspectionType = useMemo(() => request ? inspectionTypes.find(i => i.id === request.inspection_type_id) : undefined, [request, inspectionTypes]);

    // --- FIX: Respect the FILL ORDER if defined in the inspection package (inspectionType.fill_tab_order_ids) ---
    const visibleFindingCategories = useMemo(() => {
        // Use fill_tab_order_ids if available, otherwise fallback to finding_category_ids
        const visibleIds = inspectionType?.fill_tab_order_ids || inspectionType?.finding_category_ids || [];

        // Map the IDs to their corresponding category objects in the exact order they appear in visibleIds
        return visibleIds
            .map(id => customFindingCategories.find(c => c.id === id))
            .filter((c): c is CustomFindingCategory => !!c); // Remove undefined values
    }, [inspectionType, customFindingCategories]);

    // Only categories present in this request
    const requestCategories = useMemo(() => {
        const cats: { id: string; name: string }[] = [];
        visibleFindingCategories.forEach(c => {
            if (!cats.some(existing => existing.id === c.id)) {
                cats.push({ id: c.id, name: c.name });
            }
        });
        Object.keys(categoryNotes).forEach(catId => {
            if (!cats.some(existing => existing.id === catId)) {
                const found = customFindingCategories.find(c => c.id === catId);
                if (found) cats.push({ id: found.id, name: found.name });
            }
        });
        return cats;
    }, [visibleFindingCategories, categoryNotes, customFindingCategories]);

    // Get target categories strictly within this request (plus general notes if from category)
    const getTargetCategoriesForSection = useCallback((fromSectionId: string | 'general') => {
        const targets: { id: string | 'general'; name: string }[] = [];
        if (fromSectionId !== 'general') {
            targets.push({ id: 'general', name: 'الملاحظات العامة' });
        }
        requestCategories.forEach(cat => {
            if (cat.id !== fromSectionId) {
                targets.push({ id: cat.id, name: cat.name });
            }
        });
        return targets;
    }, [requestCategories]);

    // Full tab sequence for navigation
    const allTabsInOrder = useMemo(() => [
        ...visibleFindingCategories.map(c => c.id),
        'general-notes'
    ], [visibleFindingCategories]);

    const arToEnMap = useMemo(() => {
        const map = new Map<string, string>();
        if (settings?.plateCharacters) {
            settings.plateCharacters.forEach(pc => {
                map.set(pc.ar.replace('ـ', ''), pc.en);
            });
        }
        return map;
    }, [settings?.plateCharacters]);

    const allImages = useMemo(() => {
        if (!request) return [];
        const images: {
            id: string;
            imageUrl: string;
            text: string;
            categoryName: string;
            authorName: string;
        }[] = [];

        ((request?.general_notes as Note[]) || []).forEach(note => {
            if (note.image) {
                images.push({
                    id: note.id,
                    imageUrl: note.image,
                    text: note.text,
                    categoryName: 'ملاحظات عامة',
                    authorName: note.authorName || 'غير معروف',
                });
            }
        });

        Object.entries(request?.category_notes || {}).forEach(([catId, notes]) => {
            const category = customFindingCategories.find(c => c.id === catId);
            const categoryName = category ? category.name : 'قسم غير معروف';
            ((notes as Note[]) || []).forEach(note => {
                if (note.image) {
                    images.push({
                        id: note.id,
                        imageUrl: note.image,
                        text: note.text,
                        categoryName: categoryName,
                        authorName: note.authorName || 'غير معروف',
                    });
                }
            });
        });

        return images;
    }, [request, customFindingCategories]);

    const liveRequestForReview = useMemo(() => {
        if (!request) return undefined;
        return {
            ...request,
            general_notes: generalNotes,
            category_notes: categoryNotes,
            structured_findings: structuredFindings,
            activity_log: activityLog,
        };
    }, [request, generalNotes, categoryNotes, structuredFindings, activityLog]);

    const generalTextOnlyNotes = ((request?.general_notes as Note[]) || []).filter(note => !note.image);

    const getDefaultTab = useCallback(() => {
        const tabsInOrder = [
            ...visibleFindingCategories.map(c => c.id),
            'general-notes',
            'gallery',
        ];
        return tabsInOrder[0];
    }, [visibleFindingCategories]);

    const [activeTab, setActiveTab] = useState<string>(getDefaultTab());
    const [loadedTabs, setLoadedTabs] = useState<Set<string>>(new Set());

    const debounceTimeoutRef = useRef<number | null>(null);
    const syncDelayTimeoutRef = useRef<number | null>(null);
    const pendingServerUpdateRef = useRef<InspectionRequest | null>(null);
    // Tracks note IDs created or edited locally until confirmed in Realtime WAL (max 6s fallback).
    const recentlyAddedNoteIdsRef = useRef<Map<string, number>>(new Map());
    // Legacy compatibility + explicit pending delete tracking per device.
    const deletedNoteIdsRef = useRef<Map<string, number>>(new Map());
    // Tracks finding IDs created or edited locally until confirmed in Realtime WAL (max 6s fallback).
    const recentlyAddedFindingIdsRef = useRef<Map<string, number>>(new Map());
    // Legacy compatibility + explicit pending delete tracking per device.
    const deletedFindingIdsRef = useRef<Map<string, number>>(new Map());
    // Intent-based local delta tracking for conflict-free multi-device merging.
    const pendingNoteUpsertsRef = useRef<Map<string, { sectionId: string | 'general'; note: Note; ts: number }>>(new Map());
    const pendingNoteDeletesRef = useRef<Map<string, { ts: number; saved: boolean; savedAt?: number }>>(new Map());
    const pendingFindingUpsertsRef = useRef<Map<string, { finding: StructuredFinding; ts: number }>>(new Map());
    const pendingFindingDeletesRef = useRef<Map<string, { ts: number; saved: boolean; savedAt?: number }>>(new Map());
    const dirtyReorderSectionRef = useRef<string | 'general' | null>(null);
    // Presence tracking for collaborators viewing the exact same request (zero DB queries).
    const activePeersOnRequestRef = useRef<Map<string, { userId: string; name: string }>>(new Map());
    const [activePeersOnRequest, setActivePeersOnRequest] = useState<{ userId: string; name: string }[]>([]);
    const reorderModeRef = useRef<Record<string, boolean>>(reorderMode);
    useEffect(() => { reorderModeRef.current = reorderMode; }, [reorderMode]);
    const lastFocusSyncAtRef = useRef<number>(0);
    const isFocusSyncInFlightRef = useRef<boolean>(false);
    // Serializes concurrent performSave executions to prevent out-of-order overwrites.
    const activeSavePromiseRef = useRef<Promise<void> | null>(null);
    const inFlightAddNotePromisesRef = useRef<Set<Promise<void>>>(new Set());
    const performSaveRef = useRef<any>(null);
    const setPageRef = useRef(setPage);
    useEffect(() => { setPageRef.current = setPage; }, [setPage]);
    const isInitialDataLoadedRef = useRef(isInitialDataLoaded);
    useEffect(() => { isInitialDataLoadedRef.current = isInitialDataLoaded; }, [isInitialDataLoaded]);
    const isFetchingRequestRef = useRef(isFetchingRequest);
    useEffect(() => { isFetchingRequestRef.current = isFetchingRequest; }, [isFetchingRequest]);
    const loadedTabsRef = useRef(loadedTabs);
    useEffect(() => { loadedTabsRef.current = loadedTabs; }, [loadedTabs]);
    const isLockedRef = useRef(isLocked);
    useEffect(() => { isLockedRef.current = isLocked; }, [isLocked]);
    const inspectionDataRef = useRef({ generalNotes, categoryNotes, structuredFindings, voiceMemos, activityLog });
    const prevRequestRef = useRef<InspectionRequest | undefined>(undefined);
    const hasUnsavedChangesRef = useRef(hasUnsavedChanges);
    useEffect(() => {
        hasUnsavedChangesRef.current = hasUnsavedChanges;
    }, [hasUnsavedChanges]);

    // Draft Keys for LocalStorage
    const getDraftKey = useCallback((id: string) => `request_draft_${id}`, []);

    // --- Automatic Cleanup of Empty or Stale Drafts on Mount ---
    useEffect(() => {
        try {
            const keysToRemove: string[] = [];
            const now = Date.now();
            const MAX_AGE_MS = 48 * 60 * 60 * 1000; // 48 hours

            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key && key.startsWith('request_draft_')) {
                    try {
                        const val = localStorage.getItem(key);
                        if (!val) {
                            keysToRemove.push(key);
                            continue;
                        }
                        const parsed = JSON.parse(val);
                        const hasNotes = (parsed.generalNotes && parsed.generalNotes.length > 0) ||
                            (parsed.categoryNotes && Object.values(parsed.categoryNotes).some((arr: any) => arr && arr.length > 0)) ||
                            (parsed.structuredFindings && parsed.structuredFindings.length > 0);

                        if (!hasNotes) {
                            keysToRemove.push(key);
                            continue;
                        }

                        if (parsed.updatedAt) {
                            const age = now - new Date(parsed.updatedAt).getTime();
                            if (age > MAX_AGE_MS) {
                                keysToRemove.push(key);
                            }
                        }
                    } catch {
                        keysToRemove.push(key);
                    }
                }
            }

            keysToRemove.forEach(k => localStorage.removeItem(k));
        } catch (e) {
            console.warn('Drafts cleanup failed', e);
        }
    }, []);

    // --- Persist State to Local Storage on Change ---
    useEffect(() => {
        if (!request || !isInitialDataLoaded || isFetchingRequest) return;
        
        if (isLocked) {
            // إذا كان الطلب مكتمل (مقفل)، لا نحتاج لحفظه محلياً. 
            // بل نقوم بحذفه إن وجد لتفريغ مساحة التخزين في المتصفح.
            try {
                localStorage.removeItem(getDraftKey(request.id));
            } catch (e) {
                console.warn('Failed to clear draft for locked request', e);
            }
            return;
        }

        // منع حفظ مسودة فارغة لا تحتوي على أي ملاحظات لتجنب تراكم السجلات
        const hasContent = generalNotes.length > 0 || 
            Object.values(categoryNotes).some(arr => arr && arr.length > 0) || 
            structuredFindings.length > 0;

        if (!hasContent) {
            try {
                localStorage.removeItem(getDraftKey(request.id));
            } catch (e) {}
            return;
        }

        const dataToSave = {
            generalNotes,
            categoryNotes,
            structuredFindings,
            // مسح تخزين الملاحظات الصوتية (Base64) محلياً لمنع امتلاء الذاكرة
            activityLog, 
            updatedAt: new Date().toISOString()
        };
        try {
            localStorage.setItem(getDraftKey(request.id), JSON.stringify(dataToSave));
        } catch (e) {
            console.warn('Storage quota exceeded when saving draft', e);
        }
    }, [generalNotes, categoryNotes, structuredFindings, activityLog, request, isInitialDataLoaded, isFetchingRequest, isLocked, getDraftKey]);

    // Scroll to Bottom Helper
    const scrollToBottom = useCallback(() => {
        if (contentRef.current) {
            // Use a small timeout to ensure DOM has updated and layout is stable
            setTimeout(() => {
                if (contentRef.current) {
                    const scrollHeight = contentRef.current.scrollHeight;
                    const clientHeight = contentRef.current.clientHeight;
                    // Add a small extra offset (30px) to ensure the very last item is fully visible
                    contentRef.current.scrollTo({
                        top: scrollHeight - clientHeight + 30, 
                        behavior: 'smooth',
                    });
                }
            }, 100);
        }
    }, []);

    // Auto-scroll logic removed to prevent jumping during deletions and bulk updates.
    // Manual scrollToBottom is still called in handleAddNote.


    useEffect(() => {
        if (!request || isFetchingRequest) return;

        const loadContent = async () => {
            let group: 'general' | 'categories' | 'gallery' | null = null;

            if (activeTab === 'general-notes') {
                if (loadedTabs.has('general')) return;
                group = 'general';
            } else if (activeTab === 'gallery') {
                if (loadedTabs.has('general') && loadedTabs.has('categories')) return;
                group = 'gallery';
            } else {
                if (loadedTabs.has('categories')) return;
                group = 'categories';
            }

            setIsLoadingTab(true);
            try {
                // First: Check Local Storage for Draft/Failed items
                const draftStr = localStorage.getItem(getDraftKey(request.id));
                let localDraft: any = null;
                if (draftStr) {
                    try { localDraft = JSON.parse(draftStr); } catch (e) { }
                }

                // If we haven't loaded from server for this group yet, do it now
                await fetchRequestTabContent(request.id, group);

                if (isMounted.current) {
                    // --- SMART MERGE LOGIC START ---
                    // We need to merge server data (which was just set to state by fetchRequestTabContent implicitly via context update -> useEffect sync)
                    // But wait, the context update is async. We should probably rely on the 'request' prop update in the other useEffect.

                    // However, to ensure immediate availability if we have local data:
                    if (localDraft) {
                        // We set local data first if available to show "unsaved" work immediately
                        // The server sync effect below will handle the merging properly
                        if (group === 'general' && !loadedTabs.has('general')) {
                            setGeneralNotes(prev => {
                                // Prioritize local items that are 'saving' or 'error'
                                const localItems = localDraft.generalNotes || [];
                                const unsaved = localItems.filter((n: Note) => n.status === 'saving' || n.status === 'error');
                                // Merge logic handled in the main sync useEffect
                                return localItems.length > 0 ? localItems : prev;
                            });
                        }
                        // Similar logic could be applied for categories, but the main sync effect is safer
                    }

                    setLoadedTabs(prev => {
                        const newSet = new Set(prev);
                        if (group === 'gallery') {
                            newSet.add('general');
                            newSet.add('categories');
                        } else if (group) {
                            newSet.add(group);
                        }
                        return newSet;
                    });
                    setIsInitialDataLoaded(true);
                }
            } catch (error) {
                console.error("Failed to load tab content:", error);

                // Fallback to local draft if server fails
                const draftStr = localStorage.getItem(getDraftKey(request.id));
                if (draftStr && isMounted.current) {
                    try {
                        const draft = JSON.parse(draftStr);
                        if (draft.generalNotes) setGeneralNotes(draft.generalNotes);
                        if (draft.categoryNotes) setCategoryNotes(draft.categoryNotes);
                        if (draft.structuredFindings) setStructuredFindings(draft.structuredFindings);

                        addNotification({
                            title: 'تنبيه الاتصال',
                            message: 'فشل الاتصال بالسحابة. يتم عرض نسخة المسودة المحفوظة محلياً.',
                            type: 'info'
                        });
                        setIsInitialDataLoaded(true); // Treat as loaded so user can edit
                    } catch (e) {
                        console.error("Failed to parse draft:", e);
                    }
                } else {
                    addNotification({ title: 'خطأ', message: 'فشل تحميل البيانات. الرجاء التحقق من الاتصال.', type: 'error' });
                }
            } finally {
                if (isMounted.current) setIsLoadingTab(false);
            }
        };

        loadContent();
    }, [activeTab, request, loadedTabs, fetchRequestTabContent, addNotification, getDraftKey]);


    const latestRequestRef = useRef(request);
    useEffect(() => {
        if (!request) {
            latestRequestRef.current = undefined;
            return;
        }
        const prev = latestRequestRef.current;
        if (prev && prev.id === request.id) {
            // Protect fresh local inspection arrays if a lean broadcast arrives before postgres_changes
            latestRequestRef.current = {
                ...request,
                general_notes: request.general_notes ?? prev.general_notes,
                category_notes: request.category_notes ?? prev.category_notes,
                structured_findings: request.structured_findings ?? prev.structured_findings,
                voice_memos: request.voice_memos ?? prev.voice_memos,
                activity_log: request.activity_log ?? prev.activity_log,
            };
        } else {
            latestRequestRef.current = request;
        }
        if (request?.inspection_data?.field_tested_categories) {
            setFieldTestedCategories(prevTested => {
                if (JSON.stringify(prevTested) === JSON.stringify(request.inspection_data?.field_tested_categories)) {
                    return prevTested;
                }
                return request.inspection_data?.field_tested_categories || {};
            });
        }
    }, [request]);

    type FlushStateSnapshot = {
        request: InspectionRequest;
        generalNotes: Note[];
        categoryNotes: Record<string, Note[]>;
        structuredFindings: StructuredFinding[];
        voiceMemos: Record<string, VoiceMemo[]>;
        activityLog: ActivityLog[];
        pendingNoteUpserts: Map<string, { sectionId: string | 'general'; note: Note; ts: number }>;
        pendingNoteDeletes: Set<string>;
        pendingFindingUpserts: Map<string, { finding: StructuredFinding; ts: number }>;
        pendingFindingDeletes: Set<string>;
        reorderSection: string | 'general' | null;
        loadedTabs: Set<string>;
        hasActivePeers: boolean;
    };

    const performSave = useCallback(async (
        isFinalSave = false,
        finalStatus?: RequestStatus,
        overrides?: {
            activityLog?: ActivityLog[];
            structuredFindings?: StructuredFinding[];
            deletedFindingIds?: string[];
            deletedNoteIds?: string[];
            reorderSection?: string | 'general';
            forceFetchBase?: boolean;
            skipStateUpdate?: boolean;
            flushState?: FlushStateSnapshot;
        }
    ) => {
        const executeSave = async (): Promise<void> => {
            const flush = overrides?.flushState;
            const currentRequest = flush?.request ?? latestRequestRef.current;
            if (!currentRequest) return;
            if (isLockedRef.current && !finalStatus && !flush) return;

            lastInteractionRef.current = Date.now();

            // Failsafe: Don't save if we haven't successfully loaded the initial state or still fetching
            if (!flush && (!isInitialDataLoadedRef.current || isFetchingRequestRef.current)) {
                console.warn("Save aborted: Initial cloud data not loaded yet.");
                return;
            }

            const saveSnapshotTs = Date.now();
            const currentLoadedTabs = flush?.loadedTabs ?? loadedTabsRef.current;
            const localGeneralNotes = flush?.generalNotes ?? inspectionDataRef.current.generalNotes;
            const localCategoryNotes = flush?.categoryNotes ?? inspectionDataRef.current.categoryNotes;
            const localVoiceMemos = flush?.voiceMemos ?? inspectionDataRef.current.voiceMemos;
            const localFindings = flush?.structuredFindings ?? overrides?.structuredFindings ?? inspectionDataRef.current.structuredFindings;
            const finalActivityLog = flush?.activityLog ?? overrides?.activityLog ?? inspectionDataRef.current.activityLog;

            const activeNoteUpserts = flush ? flush.pendingNoteUpserts : pendingNoteUpsertsRef.current;
            const activeFindingUpserts = flush ? flush.pendingFindingUpserts : pendingFindingUpsertsRef.current;
            const activeReorderSection = flush ? flush.reorderSection : (overrides?.reorderSection ?? dirtyReorderSectionRef.current);

            const deletedNoteIdSet = new Set<string>(overrides?.deletedNoteIds || []);
            if (flush) {
                flush.pendingNoteDeletes.forEach(id => deletedNoteIdSet.add(id));
            } else {
                pendingNoteDeletesRef.current.forEach((_, id) => deletedNoteIdSet.add(id));
            }

            const deletedFindingIdSet = new Set<string>(overrides?.deletedFindingIds || []);
            if (flush) {
                flush.pendingFindingDeletes.forEach(id => deletedFindingIdSet.add(id));
            } else {
                pendingFindingDeletesRef.current.forEach((_, id) => deletedFindingIdSet.add(id));
            }

            // 1. Handle Image Uploads for items that still have localFile
            const uploadedGeneralNotes = [...localGeneralNotes];
            for (let i = 0; i < uploadedGeneralNotes.length; i++) {
                const note = uploadedGeneralNotes[i];
                if ((note.status === 'saving' || note.status === 'error') && note.localFile) {
                    try {
                        const timestamp = Date.now();
                        const customFileName = `Req-${currentRequest.request_number}_Colored_${timestamp}_${i + 1}`;
                        const url = await uploadImage(note.localFile, 'note_images', 'colored_attachments', customFileName);
                        const uploaded = { ...note, image: url, localFile: undefined };
                        uploadedGeneralNotes[i] = uploaded;
                        if (!flush && activeNoteUpserts.has(note.id)) {
                            const entry = activeNoteUpserts.get(note.id)!;
                            activeNoteUpserts.set(note.id, { ...entry, note: uploaded, ts: Date.now() });
                        }
                    } catch (e) {
                        console.error("Retry upload failed for general note:", note.id, e);
                        throw e;
                    }
                }
            }

            const uploadedCategoryNotes: Record<string, Note[]> = {};
            for (const catId in localCategoryNotes) {
                uploadedCategoryNotes[catId] = [...(localCategoryNotes[catId] || [])];
                for (let i = 0; i < uploadedCategoryNotes[catId].length; i++) {
                    const note = uploadedCategoryNotes[catId][i];
                    if ((note.status === 'saving' || note.status === 'error') && note.localFile) {
                        try {
                            const timestamp = Date.now();
                            const customFileName = `Req-${currentRequest.request_number}_Colored_${timestamp}_${catId}_${i + 1}`;
                            const url = await uploadImage(note.localFile, 'note_images', 'colored_attachments', customFileName);
                            const uploaded = { ...note, image: url, localFile: undefined };
                            uploadedCategoryNotes[catId][i] = uploaded;
                            if (!flush && activeNoteUpserts.has(note.id)) {
                                const entry = activeNoteUpserts.get(note.id)!;
                                activeNoteUpserts.set(note.id, { ...entry, note: uploaded, ts: Date.now() });
                            }
                        } catch (e) {
                            console.error("Retry upload failed for category note:", note.id, e);
                            throw e;
                        }
                    }
                }
            }

            // 2. Determine dirty columns BEFORE choosing base (avoid unnecessary DB payloads)
            let isGeneralDirty =
                (overrides?.deletedNoteIds?.length ?? 0) > 0 ||
                activeReorderSection === 'general' ||
                uploadedGeneralNotes.some(n => n.status === 'saving' || n.status === 'error') ||
                Array.from(activeNoteUpserts.values()).some(u => u.sectionId === 'general');

            if (!isGeneralDirty && (currentRequest.general_notes || []).some(n => deletedNoteIdSet.has(n.id) || (activeNoteUpserts.has(n.id) && activeNoteUpserts.get(n.id)!.sectionId !== 'general'))) {
                isGeneralDirty = true;
            }

            let isCategoryNotesDirty =
                (overrides?.deletedNoteIds?.length ?? 0) > 0 ||
                (!!activeReorderSection && activeReorderSection !== 'general') ||
                Object.values(uploadedCategoryNotes).some(arr => (arr || []).some(n => n.status === 'saving' || n.status === 'error')) ||
                Array.from(activeNoteUpserts.values()).some(u => u.sectionId !== 'general');

            if (!isCategoryNotesDirty) {
                const baseCatsCheck = currentRequest.category_notes || {};
                for (const catId in baseCatsCheck) {
                    if ((baseCatsCheck[catId] || []).some(n => deletedNoteIdSet.has(n.id) || (activeNoteUpserts.has(n.id) && activeNoteUpserts.get(n.id)!.sectionId !== catId))) {
                        isCategoryNotesDirty = true;
                        break;
                    }
                }
            }

            let isFindingsDirty =
                (overrides?.deletedFindingIds?.length ?? 0) > 0 ||
                activeFindingUpserts.size > 0 ||
                localFindings.some(f => f.status === 'saving' || f.status === 'error') ||
                (currentRequest.structured_findings || []).some(f => deletedFindingIdSet.has(f.findingId));

            // 3. Authoritative Server Base:
            // If another employee is actively viewing this same request (via Presence), fetch fresh DB row
            // right before merging so even sub-100ms concurrent deletions/additions never collide.
            let baseRequest = currentRequest;
            let fetchedFreshBase = false;
            const shouldFetchFreshBase = flush ? flush.hasActivePeers : (activePeersOnRequestRef.current.size > 0 || Boolean(overrides?.forceFetchBase));
            if (shouldFetchFreshBase) {
                try {
                    const fresh = await fetchFullRequestForSave(currentRequest.id);
                    if (fresh) {
                        baseRequest = fresh;
                        fetchedFreshBase = true;
                        if (!flush && latestRequestRef.current?.id === currentRequest.id) {
                            latestRequestRef.current = fresh;
                        }
                    }
                } catch (e) {
                    console.warn("Pre-save fresh base fetch failed, falling back to cached server state:", e);
                }
            }

            const updates: Partial<InspectionRequest> & { id: string } = {
                id: baseRequest.id,
                updated_at: new Date().toISOString()
            };

            if (finalStatus && finalStatus !== baseRequest.status) {
                updates.status = finalStatus;
            }

            // Merge Activity Log cleanly onto server base
            const serverActivityLog = baseRequest.activity_log || [];
            const localActivityLog = finalActivityLog || [];
            const newLogs = localActivityLog.filter(localLog => !serverActivityLog.some(serverLog => serverLog.id === localLog.id));
            if (newLogs.length > 0) {
                updates.activity_log = [...newLogs, ...serverActivityLog];
            } else if (overrides?.activityLog && cleanDataForComparison(overrides.activityLog) !== cleanDataForComparison(serverActivityLog)) {
                updates.activity_log = [...newLogs, ...serverActivityLog];
            }

            // --- INTENT-BASED MERGE: Server Base + Local Pending Upserts & Deletes ---
            const uploadedNoteIdSnapshot = new Set<string>();
            const uploadedFindingIdSnapshot = new Set<string>();

            if (currentLoadedTabs.has('general') && isGeneralDirty) {
                const baseGeneral = [...(baseRequest.general_notes || [])];
                const mergedGeneral: Note[] = [];

                baseGeneral.forEach(sn => {
                    if (deletedNoteIdSet.has(sn.id)) return;
                    const pending = activeNoteUpserts.get(sn.id);
                    if (pending) {
                        if (pending.sectionId === 'general') {
                            const matchedUpload = uploadedGeneralNotes.find(u => u.id === sn.id) || pending.note;
                            mergedGeneral.push(matchedUpload);
                            uploadedNoteIdSnapshot.add(sn.id);
                        }
                        // If pending.sectionId !== 'general', it was moved out of general notes -> omit from general
                        return;
                    }
                    const localUnsaved = uploadedGeneralNotes.find(ln => ln.id === sn.id && (ln.status === 'saving' || ln.status === 'error'));
                    if (localUnsaved) {
                        mergedGeneral.push(localUnsaved);
                        uploadedNoteIdSnapshot.add(sn.id);
                    } else {
                        mergedGeneral.push(sn);
                    }
                });

                // Append newly created/moved-in local general notes
                activeNoteUpserts.forEach((entry, id) => {
                    if (entry.sectionId === 'general' && !deletedNoteIdSet.has(id) && !mergedGeneral.some(n => n.id === id)) {
                        const matchedUpload = uploadedGeneralNotes.find(u => u.id === id) || entry.note;
                        mergedGeneral.push(matchedUpload);
                        uploadedNoteIdSnapshot.add(id);
                    }
                });
                uploadedGeneralNotes.forEach(ln => {
                    if ((ln.status === 'saving' || ln.status === 'error') && !deletedNoteIdSet.has(ln.id) && !mergedGeneral.some(n => n.id === ln.id)) {
                        mergedGeneral.push(ln);
                        uploadedNoteIdSnapshot.add(ln.id);
                    }
                });

                // Apply explicit reorder if user just reordered General Notes
                let orderedGeneral = mergedGeneral;
                if (activeReorderSection === 'general') {
                    const localOrderIds = uploadedGeneralNotes.map(n => n.id);
                    const byId = new Map(mergedGeneral.map(n => [n.id, n]));
                    const reordered: Note[] = [];
                    localOrderIds.forEach(id => {
                        const found = byId.get(id);
                        if (found) {
                            reordered.push(found);
                            byId.delete(id);
                        }
                    });
                    byId.forEach(n => reordered.push(n));
                    orderedGeneral = reordered;
                }

                const cleanedGeneral = clean(orderedGeneral) as Note[];
                if (cleanDataForComparison(cleanedGeneral) !== cleanDataForComparison(baseRequest.general_notes || [])) {
                    updates.general_notes = cleanedGeneral;
                }
            }

            if (currentLoadedTabs.has('categories') && isCategoryNotesDirty) {
                const baseCategoryNotes = baseRequest.category_notes || {};
                const mergedCategoryNotes: Record<string, Note[]> = {};

                const allCatIds = new Set<string>([
                    ...Object.keys(baseCategoryNotes),
                    ...Object.keys(uploadedCategoryNotes),
                ]);
                activeNoteUpserts.forEach(entry => {
                    if (entry.sectionId !== 'general') allCatIds.add(entry.sectionId);
                });

                allCatIds.forEach(catId => {
                    const baseList = baseCategoryNotes[catId] || [];
                    const localList = uploadedCategoryNotes[catId] || [];
                    const mergedList: Note[] = [];

                    baseList.forEach(sn => {
                        if (deletedNoteIdSet.has(sn.id)) return;
                        const pending = activeNoteUpserts.get(sn.id);
                        if (pending) {
                            if (pending.sectionId === catId) {
                                const matchedUpload = localList.find(u => u.id === sn.id) || pending.note;
                                mergedList.push(matchedUpload);
                                uploadedNoteIdSnapshot.add(sn.id);
                            }
                            return;
                        }
                        const localUnsaved = localList.find(ln => ln.id === sn.id && (ln.status === 'saving' || ln.status === 'error'));
                        if (localUnsaved) {
                            mergedList.push(localUnsaved);
                            uploadedNoteIdSnapshot.add(sn.id);
                        } else {
                            mergedList.push(sn);
                        }
                    });

                    // Append newly created/moved-in local notes for this category
                    activeNoteUpserts.forEach((entry, id) => {
                        if (entry.sectionId === catId && !deletedNoteIdSet.has(id) && !mergedList.some(n => n.id === id)) {
                            const matchedUpload = localList.find(u => u.id === id) || entry.note;
                            mergedList.push(matchedUpload);
                            uploadedNoteIdSnapshot.add(id);
                        }
                    });
                    localList.forEach(ln => {
                        if ((ln.status === 'saving' || ln.status === 'error') && !deletedNoteIdSet.has(ln.id) && !mergedList.some(n => n.id === ln.id)) {
                            mergedList.push(ln);
                            uploadedNoteIdSnapshot.add(ln.id);
                        }
                    });

                    // Apply explicit reorder if user just reordered this category
                    let finalList = mergedList;
                    if (activeReorderSection === catId) {
                        const localOrderIds = localList.map(n => n.id);
                        const byId = new Map(mergedList.map(n => [n.id, n]));
                        const reordered: Note[] = [];
                        localOrderIds.forEach(id => {
                            const found = byId.get(id);
                            if (found) {
                                reordered.push(found);
                                byId.delete(id);
                            }
                        });
                        byId.forEach(n => reordered.push(n));
                        finalList = reordered;
                    }

                    if (finalList.length > 0) {
                        mergedCategoryNotes[catId] = finalList;
                    }
                });

                const cleanedCategories = cleanCategoryNotes(mergedCategoryNotes);
                if (cleanDataForComparison(cleanedCategories) !== cleanDataForComparison(baseRequest.category_notes || {})) {
                    updates.category_notes = cleanedCategories;
                }
            }

            if (currentLoadedTabs.has('categories') && isFindingsDirty) {
                const mergedFindingsMap = new Map<string, StructuredFinding>();
                (baseRequest.structured_findings || []).forEach(f => {
                    if (!deletedFindingIdSet.has(f.findingId)) {
                        mergedFindingsMap.set(f.findingId, f);
                    }
                });

                // Apply ONLY local pending finding upserts & genuinely unsaved local findings
                // (never re-merge old already-saved findings that another device deleted)
                activeFindingUpserts.forEach((entry, fid) => {
                    if (!deletedFindingIdSet.has(fid)) {
                        const localOverride = localFindings.find(f => f.findingId === fid) || entry.finding;
                        mergedFindingsMap.set(fid, localOverride);
                        uploadedFindingIdSnapshot.add(fid);
                    }
                });
                localFindings.forEach(f => {
                    if ((f.status === 'saving' || f.status === 'error') && !deletedFindingIdSet.has(f.findingId)) {
                        mergedFindingsMap.set(f.findingId, f);
                        uploadedFindingIdSnapshot.add(f.findingId);
                    }
                });

                if (overrides?.deletedFindingIds) {
                    overrides.deletedFindingIds.forEach(id => mergedFindingsMap.delete(id));
                }

                const cleanedFindings = clean(Array.from(mergedFindingsMap.values())) as StructuredFinding[];
                if (cleanDataForComparison(cleanedFindings) !== cleanDataForComparison(baseRequest.structured_findings || [])) {
                    updates.structured_findings = cleanedFindings;
                }
            }

            const cleanedLocalVoice = cleanVoiceMemos(localVoiceMemos);
            if (currentLoadedTabs.has('categories') && cleanDataForComparison(cleanedLocalVoice) !== cleanDataForComparison(baseRequest.voice_memos || {})) {
                updates.voice_memos = cleanedLocalVoice;
            }

            const hasStatusChange = updates.status !== undefined;
            const hasGeneralChange = updates.general_notes !== undefined;
            const hasCategoryChange = updates.category_notes !== undefined || updates.structured_findings !== undefined || updates.voice_memos !== undefined;
            const hasLogChange = updates.activity_log !== undefined;

            const isItemUploadedMatch = <T extends { status?: 'saving' | 'saved' | 'error' }>(item: T, uploaded: T | undefined): boolean => {
                if (!uploaded) return false;
                if ((item as any).localFile && !(uploaded as any).localFile && (uploaded as any).image && (item as any).text === (uploaded as any).text) {
                    return true;
                }
                return cleanDataForComparison(uploaded) === cleanDataForComparison(item);
            };

            const markMatchedItemsSaved = <T extends { status?: 'saving' | 'saved' | 'error' }>(prevItems: T[], currentUploaded: T[], idKey: keyof T = 'id' as keyof T): T[] => {
                return prevItems.map(item => {
                    if (item.status === 'saving' || item.status === 'error') {
                        const uploaded = currentUploaded.find(u => u[idKey] === item[idKey]);
                        if (!isItemUploadedMatch(item, uploaded)) {
                            return item;
                        }
                        return { ...item, ...uploaded, status: 'saved' } as T;
                    }
                    return item;
                });
            };

            if (!hasStatusChange && !hasGeneralChange && !hasCategoryChange && !hasLogChange) {
                if (!flush) {
                    uploadedNoteIdSnapshot.forEach(id => {
                        const entry = pendingNoteUpsertsRef.current.get(id);
                        if (entry && entry.ts <= saveSnapshotTs) pendingNoteUpsertsRef.current.delete(id);
                    });
                    uploadedFindingIdSnapshot.forEach(fid => {
                        const entry = pendingFindingUpsertsRef.current.get(fid);
                        if (entry && entry.ts <= saveSnapshotTs) pendingFindingUpsertsRef.current.delete(fid);
                    });
                    if (dirtyReorderSectionRef.current === activeReorderSection) {
                        dirtyReorderSectionRef.current = null;
                    }
                }
                if (isMounted.current && !overrides?.skipStateUpdate && !flush && latestRequestRef.current?.id === baseRequest.id) {
                    if (currentLoadedTabs.has('general')) {
                        const nextGen = markMatchedItemsSaved(inspectionDataRef.current.generalNotes, uploadedGeneralNotes);
                        inspectionDataRef.current.generalNotes = nextGen;
                        setGeneralNotes(prev => markMatchedItemsSaved(prev, uploadedGeneralNotes));
                    }
                    if (currentLoadedTabs.has('categories')) {
                        const nextFind = markMatchedItemsSaved(inspectionDataRef.current.structuredFindings, localFindings, 'findingId' as keyof StructuredFinding);
                        inspectionDataRef.current.structuredFindings = nextFind;
                        setStructuredFindings(prev => markMatchedItemsSaved(prev, localFindings, 'findingId' as keyof StructuredFinding));
                        setCategoryNotes(prev => {
                            const newMap = { ...prev };
                            for (const key in newMap) {
                                newMap[key] = markMatchedItemsSaved(newMap[key], uploadedCategoryNotes[key] || []);
                            }
                            inspectionDataRef.current.categoryNotes = newMap;
                            return newMap;
                        });
                    }
                    setHasUnsavedChanges(false);
                    hasUnsavedChangesRef.current = false;
                }
                return;
            }

            const payloadSize = estimateObjectSize(updates);
            trackDataTransfer(payloadSize);

            try {
                await updateRequest(updates);

                const savedServerSnapshot = { ...baseRequest, ...updates } as InspectionRequest;

                if (flush) return;

                if (latestRequestRef.current?.id === baseRequest.id) {
                    latestRequestRef.current = savedServerSnapshot;
                }

                // Clear pending upsert intents that were covered by this save;
                // hold short 5s WAL-echo protection until Postgres WAL confirms them.
                const confirmedAt = Date.now();
                uploadedNoteIdSnapshot.forEach(id => {
                    const entry = pendingNoteUpsertsRef.current.get(id);
                    if (entry && entry.ts <= saveSnapshotTs) {
                        pendingNoteUpsertsRef.current.delete(id);
                        recentlyAddedNoteIdsRef.current.set(id, confirmedAt);
                    }
                });
                uploadedFindingIdSnapshot.forEach(fid => {
                    const entry = pendingFindingUpsertsRef.current.get(fid);
                    if (entry && entry.ts <= saveSnapshotTs) {
                        pendingFindingUpsertsRef.current.delete(fid);
                        recentlyAddedFindingIdsRef.current.set(fid, confirmedAt);
                    }
                });
                deletedNoteIdSet.forEach(id => {
                    const delEntry = pendingNoteDeletesRef.current.get(id);
                    if (delEntry) {
                        pendingNoteDeletesRef.current.set(id, { ...delEntry, saved: true, savedAt: confirmedAt });
                    }
                });
                deletedFindingIdSet.forEach(fid => {
                    const delEntry = pendingFindingDeletesRef.current.get(fid);
                    if (delEntry) {
                        pendingFindingDeletesRef.current.set(fid, { ...delEntry, saved: true, savedAt: confirmedAt });
                    }
                });
                if (dirtyReorderSectionRef.current === activeReorderSection) {
                    dirtyReorderSectionRef.current = null;
                }

                // Update inspectionDataRef synchronously for any queued save
                if (currentLoadedTabs.has('general')) {
                    inspectionDataRef.current.generalNotes = markMatchedItemsSaved(inspectionDataRef.current.generalNotes, uploadedGeneralNotes);
                }
                if (currentLoadedTabs.has('categories')) {
                    inspectionDataRef.current.structuredFindings = markMatchedItemsSaved(inspectionDataRef.current.structuredFindings, localFindings, 'findingId' as keyof StructuredFinding);
                    const nextCatMap = { ...inspectionDataRef.current.categoryNotes };
                    for (const key in nextCatMap) {
                        nextCatMap[key] = markMatchedItemsSaved(nextCatMap[key], uploadedCategoryNotes[key] || []);
                    }
                    inspectionDataRef.current.categoryNotes = nextCatMap;
                }

                const stillHasUnsaved =
                    pendingNoteUpsertsRef.current.size > 0 ||
                    pendingFindingUpsertsRef.current.size > 0 ||
                    inspectionDataRef.current.generalNotes.some(n => n.status === 'saving' || n.status === 'error') ||
                    inspectionDataRef.current.structuredFindings.some(f => f.status === 'saving' || f.status === 'error') ||
                    Object.values(inspectionDataRef.current.categoryNotes).some(arr => (arr || []).some(n => n.status === 'saving' || n.status === 'error'));

                if (isMounted.current && !overrides?.skipStateUpdate && latestRequestRef.current?.id === baseRequest.id) {
                    if (currentLoadedTabs.has('general')) {
                        setGeneralNotes(prev => markMatchedItemsSaved(prev, uploadedGeneralNotes));
                    }
                    if (currentLoadedTabs.has('categories')) {
                        setStructuredFindings(prev => markMatchedItemsSaved(prev, localFindings, 'findingId' as keyof StructuredFinding));
                        setCategoryNotes(prev => {
                            const newMap = { ...prev };
                            for (const key in newMap) {
                                newMap[key] = markMatchedItemsSaved(newMap[key], uploadedCategoryNotes[key] || []);
                            }
                            return newMap;
                        });
                    }

                    // If we pulled a fresh collaborative base from DB during active multi-user editing,
                    // also reconcile any peer updates into local state right away.
                    if (fetchedFreshBase && handleServerUpdateRef.current) {
                        handleServerUpdateRef.current(savedServerSnapshot, { skipContextSync: true });
                    }

                    if (stillHasUnsaved) {
                        setHasUnsavedChanges(true);
                        hasUnsavedChangesRef.current = true;
                        if (debounceTimeoutRef.current) clearTimeout(debounceTimeoutRef.current);
                        debounceTimeoutRef.current = window.setTimeout(() => {
                            if (isMounted.current && performSaveRef.current) performSaveRef.current();
                        }, 800);
                    } else {
                        setHasUnsavedChanges(false);
                        hasUnsavedChangesRef.current = false;
                    }
                }

            } catch (error) {
                console.error("Failed to auto-save request:", error);
                if (isMounted.current && !overrides?.skipStateUpdate && !flush && latestRequestRef.current?.id === baseRequest.id) {
                    const toError = <T extends { status?: 'saving' | 'saved' | 'error' }>(items: T[]): T[] => items.map(item => item.status === 'saving' ? { ...item, status: 'error' } : item);

                    setGeneralNotes(prev => {
                        const next = toError(prev);
                        inspectionDataRef.current.generalNotes = next;
                        return next;
                    });
                    setStructuredFindings(prev => {
                        const next = toError(prev);
                        inspectionDataRef.current.structuredFindings = next;
                        return next;
                    });
                    setCategoryNotes(prev => {
                        const newMap = { ...prev };
                        for (const key in newMap) { newMap[key] = toError(newMap[key]); }
                        inspectionDataRef.current.categoryNotes = newMap;
                        return newMap;
                    });
                    setHasUnsavedChanges(true);
                    hasUnsavedChangesRef.current = true;
                }
                throw error;
            }
        };

        const prevPromise = activeSavePromiseRef.current;
        const currentPromise = (async () => {
            if (prevPromise) {
                try { await prevPromise; } catch { /* previous failure does not block subsequent save */ }
            }
            await executeSave();
        })();

        activeSavePromiseRef.current = currentPromise;
        try {
            await currentPromise;
        } finally {
            if (activeSavePromiseRef.current === currentPromise) {
                activeSavePromiseRef.current = null;
            }
        }
    }, [updateRequest, fetchFullRequestForSave, trackDataTransfer, setHasUnsavedChanges, uploadImage]);

    useEffect(() => {
        performSaveRef.current = performSave;
    }, [performSave]);

    const debouncedSave = useCallback(() => {
        if (isLockedRef.current || !isInitialDataLoadedRef.current || isFetchingRequestRef.current) return;
        setHasUnsavedChanges(true);
        hasUnsavedChangesRef.current = true;
        lastInteractionRef.current = Date.now();
        if (debounceTimeoutRef.current) clearTimeout(debounceTimeoutRef.current);
        debounceTimeoutRef.current = window.setTimeout(() => { if (isMounted.current) performSave(); }, 1500);
    }, [performSave, setHasUnsavedChanges]);

    const addActivityLogEntry = useCallback((action: string, details: string, imageUrl?: string, linkId?: string, linkPage?: Page) => {
        if (isLocked) return;
        const newLog = createActivityLog(action, details, imageUrl, linkId, linkPage);
        if (newLog) {
            setActivityLog(prev => {
                const updated = [newLog, ...prev];
                inspectionDataRef.current.activityLog = updated;
                return updated;
            });
            debouncedSave();
        }
    }, [createActivityLog, debouncedSave, isLocked]);


    const statusUpdateAttemptedRef = useRef<string | null>(null);
    useEffect(() => {
        if (request && request.status === RequestStatus.NEW && can('fill_requests') && statusUpdateAttemptedRef.current !== request.id) {
            statusUpdateAttemptedRef.current = request.id;
            const newLog = createActivityLog('تغيير حالة الطلب', 'تم تغيير الحالة من "جديد" إلى "قيد التنفيذ"');
            if (newLog) {
                const updates = {
                    id: request.id,
                    status: RequestStatus.IN_PROGRESS,
                    activity_log: [newLog, ...(request.activity_log || [])]
                };
                updateRequest(updates).catch(err => {
                    console.error("Failed to update status to In Progress:", err);
                    addNotification({ title: 'خطأ', message: 'فشل تحديث حالة الطلب تلقائياً.', type: 'error' });
                });
            }
        }
    }, [request?.id, request?.status, can, updateRequest, createActivityLog, addNotification]);

    useEffect(() => {
        inspectionDataRef.current = { generalNotes, categoryNotes, structuredFindings, voiceMemos, activityLog };
    }, [generalNotes, categoryNotes, structuredFindings, voiceMemos, activityLog]);

    const handleServerUpdateRef = useRef<((serverRequest: InspectionRequest, options?: { skipContextSync?: boolean }) => void) | null>(null);

    const handleServerUpdate = useCallback((serverRequest: InspectionRequest, options?: { skipContextSync?: boolean }) => {
        if (!serverRequest || !serverRequest.id) return;

        // Keep latestRequestRef immediately up-to-date (preserving content fields if lean broadcast omitted them)
        const prevLatest = latestRequestRef.current;
        if (!prevLatest || prevLatest.id === serverRequest.id) {
            latestRequestRef.current = prevLatest
                ? {
                    ...prevLatest,
                    ...serverRequest,
                    general_notes: serverRequest.general_notes ?? prevLatest.general_notes,
                    category_notes: serverRequest.category_notes ?? prevLatest.category_notes,
                    structured_findings: serverRequest.structured_findings ?? prevLatest.structured_findings,
                    voice_memos: serverRequest.voice_memos ?? prevLatest.voice_memos,
                    activity_log: serverRequest.activity_log ?? prevLatest.activity_log,
                }
                : serverRequest;
        }

        // Update root & content fields in global state when triggered from direct channel or fetch
        if (!options?.skipContextSync) {
            setRequests(prev => {
                const existing = prev.find(r => r.id === serverRequest.id);
                if (
                    existing &&
                    existing.updated_at === serverRequest.updated_at &&
                    existing.status === serverRequest.status &&
                    existing.general_notes === serverRequest.general_notes &&
                    existing.category_notes === serverRequest.category_notes &&
                    existing.structured_findings === serverRequest.structured_findings
                ) {
                    return prev;
                }
                if (existing) {
                    return prev.map(r => r.id === serverRequest.id ? { ...r, ...serverRequest } : r);
                }
                return [serverRequest, ...prev];
            });
            setSearchedRequests(prev => {
                if (!prev) return null;
                const existing = prev.find(r => r.id === serverRequest.id);
                if (
                    existing &&
                    existing.updated_at === serverRequest.updated_at &&
                    existing.status === serverRequest.status &&
                    existing.general_notes === serverRequest.general_notes &&
                    existing.category_notes === serverRequest.category_notes &&
                    existing.structured_findings === serverRequest.structured_findings
                ) {
                    return prev;
                }
                return prev.map(r => r.id === serverRequest.id ? { ...r, ...serverRequest } : r);
            });
        }

        // Defer UI list replacement ONLY while actively dragging in reorder mode so drag state doesn't jump
        if (Object.values(reorderModeRef.current).some(Boolean)) {
            pendingServerUpdateRef.current = serverRequest;
            if (syncDelayTimeoutRef.current) clearTimeout(syncDelayTimeoutRef.current);
            syncDelayTimeoutRef.current = window.setTimeout(() => {
                if (pendingServerUpdateRef.current && isMounted.current && !Object.values(reorderModeRef.current).some(Boolean)) {
                    const pending = pendingServerUpdateRef.current;
                    pendingServerUpdateRef.current = null;
                    handleServerUpdate(pending, { skipContextSync: true });
                }
            }, 1500);
            return;
        }

        const cleanForSyncCompare = (data: any) => JSON.stringify(data, (key, value) =>
            ['status', 'localFile', 'localBlob', 'isTranscribing', 'isEditingTranscription', 'originalText', 'translations', 'displayTranslation'].includes(key) ? undefined : value
        );

        const now = Date.now();
        // Prune expired tracking entries (short 6s window for confirmed WAL echo protection)
        recentlyAddedNoteIdsRef.current.forEach((time, id) => {
            if (now - time > 6000) recentlyAddedNoteIdsRef.current.delete(id);
        });
        deletedNoteIdsRef.current.forEach((time, id) => {
            if (now - time > 15000) deletedNoteIdsRef.current.delete(id);
        });
        pendingNoteDeletesRef.current.forEach((entry, id) => {
            if ((entry.saved && entry.savedAt && now - entry.savedAt > 8000) || (!entry.saved && now - entry.ts > 60000)) {
                pendingNoteDeletesRef.current.delete(id);
                deletedNoteIdsRef.current.delete(id);
            }
        });
        recentlyAddedFindingIdsRef.current.forEach((time, id) => {
            if (now - time > 6000) recentlyAddedFindingIdsRef.current.delete(id);
        });
        deletedFindingIdsRef.current.forEach((time, id) => {
            if (now - time > 15000) deletedFindingIdsRef.current.delete(id);
        });
        pendingFindingDeletesRef.current.forEach((entry, id) => {
            if ((entry.saved && entry.savedAt && now - entry.savedAt > 5000) || (!entry.saved && now - entry.ts > 60000)) {
                pendingFindingDeletesRef.current.delete(id);
                deletedFindingIdsRef.current.delete(id);
            }
        });

        // 1. General Notes (no blocking empty-array guard!)
        if (serverRequest.general_notes !== undefined && serverRequest.general_notes !== null) {
            const rawServerGeneral = serverRequest.general_notes || [];
            rawServerGeneral.forEach(sn => {
                // Once confirmed in server payload, release short WAL protection
                if (!pendingNoteUpsertsRef.current.has(sn.id)) {
                    recentlyAddedNoteIdsRef.current.delete(sn.id);
                }
                const delEntry = pendingNoteDeletesRef.current.get(sn.id);
                if (!delEntry) return;
            });
            pendingNoteDeletesRef.current.forEach((entry, id) => {
                // If delete was saved and server now omits it (even if in category), allow clearing later if not in category either
                if (entry.saved && !rawServerGeneral.some(sn => sn.id === id) && !Object.values(serverRequest.category_notes || {}).some(arr => (arr || []).some(sn => sn.id === id))) {
                    pendingNoteDeletesRef.current.delete(id);
                    deletedNoteIdsRef.current.delete(id);
                }
            });

            const serverGeneralNotes: Note[] = [];
            rawServerGeneral.forEach(sn => {
                if (pendingNoteDeletesRef.current.has(sn.id) || deletedNoteIdsRef.current.has(sn.id)) return;
                const pending = pendingNoteUpsertsRef.current.get(sn.id);
                if (pending) {
                    if (pending.sectionId === 'general') {
                        serverGeneralNotes.push(pending.note);
                    }
                    // If moved out of general locally, omit here
                    return;
                }
                serverGeneralNotes.push({ ...sn, status: 'saved' });
            });

            setGeneralNotes(prev => {
                const merged = [...serverGeneralNotes];
                // Keep locally unsaved/pending-upsert/recently-saved notes not yet in server payload
                pendingNoteUpsertsRef.current.forEach((entry, id) => {
                    if (entry.sectionId === 'general' && !pendingNoteDeletesRef.current.has(id) && !merged.some(sn => sn.id === id)) {
                        merged.push(entry.note);
                    }
                });
                prev.forEach(localNote => {
                    if (pendingNoteDeletesRef.current.has(localNote.id) || deletedNoteIdsRef.current.has(localNote.id)) return;
                    const pending = pendingNoteUpsertsRef.current.get(localNote.id);
                    if (pending && pending.sectionId !== 'general') return;
                    if (merged.some(sn => sn.id === localNote.id)) return;

                    const isUnsaved = localNote.status === 'saving' || localNote.status === 'error';
                    const isRecentlySaved = recentlyAddedNoteIdsRef.current.has(localNote.id);
                    if (isUnsaved || isRecentlySaved) {
                        merged.push(localNote);
                    }
                });

                if (cleanForSyncCompare(merged) !== cleanForSyncCompare(prev)) {
                    inspectionDataRef.current.generalNotes = merged;
                    return merged;
                }
                return prev;
            });
        }

        // 2. Category Notes (no blocking empty-object guard!)
        if (serverRequest.category_notes !== undefined && serverRequest.category_notes !== null) {
            const serverCategoryNotes = serverRequest.category_notes || {};
            const cleanedServerCatNotes: Record<string, Note[]> = {};

            Object.keys(serverCategoryNotes).forEach(catId => {
                const list: Note[] = [];
                (serverCategoryNotes[catId] || []).forEach(sn => {
                    if (!pendingNoteUpsertsRef.current.has(sn.id)) {
                        recentlyAddedNoteIdsRef.current.delete(sn.id);
                    }
                    if (pendingNoteDeletesRef.current.has(sn.id) || deletedNoteIdsRef.current.has(sn.id)) return;
                    const pending = pendingNoteUpsertsRef.current.get(sn.id);
                    if (pending) {
                        if (pending.sectionId === catId) {
                            list.push(pending.note);
                        }
                        return;
                    }
                    list.push({ ...sn, status: 'saved' });
                });
                cleanedServerCatNotes[catId] = list;
            });

            setCategoryNotes(prev => {
                const newMap: Record<string, Note[]> = {};
                Object.keys(cleanedServerCatNotes).forEach(catId => {
                    newMap[catId] = [...(cleanedServerCatNotes[catId] || [])];
                });

                // Add any pending upserts for categories (including newly created/moved-in)
                pendingNoteUpsertsRef.current.forEach((entry, id) => {
                    if (entry.sectionId !== 'general' && !pendingNoteDeletesRef.current.has(id)) {
                        if (!newMap[entry.sectionId]) newMap[entry.sectionId] = [];
                        if (!newMap[entry.sectionId].some(sn => sn.id === id)) {
                            newMap[entry.sectionId].push(entry.note);
                        }
                    }
                });

                Object.keys(prev).forEach(catId => {
                    const localNotes = prev[catId] || [];
                    localNotes.forEach(localNote => {
                        if (pendingNoteDeletesRef.current.has(localNote.id) || deletedNoteIdsRef.current.has(localNote.id)) return;
                        const pending = pendingNoteUpsertsRef.current.get(localNote.id);
                        if (pending && pending.sectionId !== catId) return;
                        if (newMap[catId]?.some(sn => sn.id === localNote.id)) return;

                        const isUnsaved = localNote.status === 'saving' || localNote.status === 'error';
                        const isRecentlySaved = recentlyAddedNoteIdsRef.current.has(localNote.id);
                        if (isUnsaved || isRecentlySaved) {
                            if (!newMap[catId]) newMap[catId] = [];
                            newMap[catId].push(localNote);
                        }
                    });

                    if (newMap[catId] && newMap[catId].length === 0 && !cleanedServerCatNotes[catId]?.length) {
                        delete newMap[catId];
                    }
                });

                if (cleanForSyncCompare(newMap) !== cleanForSyncCompare(prev)) {
                    inspectionDataRef.current.categoryNotes = newMap;
                    return newMap;
                }
                return prev;
            });
        }

        // 3. Structured Findings (no blocking empty-array guard + clear WAL protection on server confirmation!)
        if (serverRequest.structured_findings !== undefined && serverRequest.structured_findings !== null) {
            const rawServerFindings = serverRequest.structured_findings || [];

            // Clear confirmed deletions when server payload no longer contains them (allows fast delete-then-readd!)
            pendingFindingDeletesRef.current.forEach((entry, fid) => {
                if (entry.saved && !rawServerFindings.some(sf => sf.findingId === fid)) {
                    pendingFindingDeletesRef.current.delete(fid);
                    deletedFindingIdsRef.current.delete(fid);
                }
            });

            const serverFindings: StructuredFinding[] = [];
            rawServerFindings.forEach(sf => {
                if (!pendingFindingUpsertsRef.current.has(sf.findingId)) {
                    recentlyAddedFindingIdsRef.current.delete(sf.findingId);
                }
                if (pendingFindingDeletesRef.current.has(sf.findingId) || deletedFindingIdsRef.current.has(sf.findingId)) return;
                const pending = pendingFindingUpsertsRef.current.get(sf.findingId);
                serverFindings.push(pending ? pending.finding : { ...sf, status: 'saved' });
            });

            setStructuredFindings(prev => {
                const mergedMap = new Map<string, StructuredFinding>();
                serverFindings.forEach(f => mergedMap.set(f.findingId, f));

                pendingFindingUpsertsRef.current.forEach((entry, fid) => {
                    if (!pendingFindingDeletesRef.current.has(fid) && !mergedMap.has(fid)) {
                        mergedMap.set(fid, entry.finding);
                    }
                });

                prev.forEach(localFinding => {
                    if (pendingFindingDeletesRef.current.has(localFinding.findingId) || deletedFindingIdsRef.current.has(localFinding.findingId)) return;
                    if (mergedMap.has(localFinding.findingId)) return;

                    const isUnsaved = localFinding.status === 'error' || localFinding.status === 'saving';
                    const isRecentlySaved = recentlyAddedFindingIdsRef.current.has(localFinding.findingId);
                    if (isUnsaved || isRecentlySaved) {
                        mergedMap.set(localFinding.findingId, localFinding);
                    }
                });

                const newArr = Array.from(mergedMap.values());
                if (cleanForSyncCompare(newArr) !== cleanForSyncCompare(prev)) {
                    inspectionDataRef.current.structuredFindings = newArr;
                    return newArr;
                }
                return prev;
            });
        }

        // 4. Voice Memos
        if (serverRequest.voice_memos !== undefined && serverRequest.voice_memos !== null) {
            setVoiceMemos(prev => {
                if (cleanForSyncCompare(serverRequest.voice_memos) !== cleanForSyncCompare(prev)) {
                    const next = serverRequest.voice_memos || {};
                    inspectionDataRef.current.voiceMemos = next;
                    return next;
                }
                return prev;
            });
        }

        // 5. Activity Log
        if (serverRequest.activity_log !== undefined && serverRequest.activity_log !== null) {
            const serverActivityLog = serverRequest.activity_log || [];
            setActivityLog(prev => {
                if (isClearingLogsRef.current) {
                    if (serverActivityLog.some(l => l.action === 'مسح سجل النشاط')) {
                        isClearingLogsRef.current = false;
                    }
                    inspectionDataRef.current.activityLog = serverActivityLog;
                    return serverActivityLog;
                }
                const combined = [...serverActivityLog];
                prev.forEach(l => {
                    if (!combined.find(sl => sl.id === l.id)) combined.push(l);
                });
                combined.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
                if (JSON.stringify(combined) !== JSON.stringify(prev)) {
                    inspectionDataRef.current.activityLog = combined;
                    return combined;
                }
                return prev;
            });
        }

    }, [setRequests, setSearchedRequests]);

    useEffect(() => {
        handleServerUpdateRef.current = handleServerUpdate;
    }, [handleServerUpdate]);

    // --- REALTIME SUBSCRIPTION WITH PRESENCE & AUTO-RECONNECT ---
    const requestIdForRealtime = request?.id;
    useEffect(() => {
        if (!requestIdForRealtime) return;

        let channel: any = null;
        let reconnectTimer: number | null = null;
        let isDisposed = false;
        const myUserId = authUser?.id || `anon-${Math.random().toString(36).slice(2, 8)}`;
        const myUserName = authUser?.name || 'موظف';

        const setupChannel = async () => {
            if (isDisposed) return;

            try {
                const { data: { session } } = await supabase.auth.getSession();
                if (session?.access_token) {
                    await supabase.realtime.setAuth(session.access_token);
                }
            } catch (e) {
                console.warn('Realtime setAuth warning:', e);
            }
            if (isDisposed) return;

            if (channel) {
                try { await supabase.removeChannel(channel); } catch {}
                channel = null;
            }

            channel = supabase
                .channel(`request-${requestIdForRealtime}`, {
                    config: {
                        presence: { key: myUserId }
                    }
                })
                .on(
                    'postgres_changes',
                    {
                        event: 'UPDATE',
                        schema: 'public',
                        table: 'inspection_requests',
                        filter: `id=eq.${requestIdForRealtime}`
                    },
                    (payload) => {
                        const newRequest = payload.new as InspectionRequest;
                        handleServerUpdateRef.current?.(newRequest);
                    }
                )
                .on('presence', { event: 'sync' }, () => {
                    if (!channel || isDisposed) return;
                    const state = channel.presenceState() as Record<string, any[]>;
                    const peers = new Map<string, { userId: string; name: string }>();
                    Object.entries(state).forEach(([key, entries]) => {
                        const first = entries?.[0];
                        const peerUserId = first?.userId || key;
                        if (peerUserId && peerUserId !== myUserId) {
                            peers.set(peerUserId, {
                                userId: peerUserId,
                                name: first?.name || 'موظف آخر'
                            });
                        }
                    });
                    activePeersOnRequestRef.current = peers;
                    setActivePeersOnRequest(Array.from(peers.values()));
                })
                .subscribe(async (status) => {
                    if (isDisposed) return;
                    if (status === 'SUBSCRIBED') {
                        try {
                            await channel.track({
                                userId: myUserId,
                                name: myUserName,
                                joined_at: new Date().toISOString()
                            });
                        } catch {}
                    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
                        console.warn(`Request channel ${requestIdForRealtime} status: ${status}`);
                        if (!reconnectTimer && !isDisposed) {
                            reconnectTimer = window.setTimeout(async () => {
                                reconnectTimer = null;
                                if (isDisposed) return;
                                await setupChannel();
                                if (!isDisposed && isInitialDataLoadedRef.current && fetchAndUpdateSingleRequestRef.current) {
                                    try {
                                        const fresh = await fetchAndUpdateSingleRequestRef.current(requestIdForRealtime);
                                        if (fresh && isMounted.current && !isDisposed) {
                                            handleServerUpdateRef.current?.(fresh);
                                        }
                                    } catch {}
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
            activePeersOnRequestRef.current.clear();
            setActivePeersOnRequest([]);
            if (channel) {
                supabase.removeChannel(channel);
            }
        };
    }, [requestIdForRealtime, authUser?.id, authUser?.name]);

    // --- BROWSER TAB VISIBILITY & FOCUS RESILIENCY (with deduplication & cooldown) ---
    useEffect(() => {
        const handleVisibilityChange = async () => {
            if (document.visibilityState !== 'visible' || !selectedRequestId || !isInitialDataLoaded) return;

            // Flush unsaved local changes immediately when returning to tab
            if (hasUnsavedChangesRef.current) {
                performSave();
            }

            const now = Date.now();
            if (isFocusSyncInFlightRef.current || now - lastFocusSyncAtRef.current < 3000) {
                return;
            }
            lastFocusSyncAtRef.current = now;
            isFocusSyncInFlightRef.current = true;

            try {
                const fresh = await fetchAndUpdateSingleRequest(selectedRequestId);
                if (fresh && isMounted.current) {
                    handleServerUpdate(fresh);
                }
            } catch (e) {
                console.warn("Visibility re-fetch failed:", e);
            } finally {
                isFocusSyncInFlightRef.current = false;
            }
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);
        window.addEventListener('focus', handleVisibilityChange);
        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            window.removeEventListener('focus', handleVisibilityChange);
        };
    }, [selectedRequestId, isInitialDataLoaded, performSave, fetchAndUpdateSingleRequest, handleServerUpdate]);

    const fetchAndUpdateSingleRequestRef = useRef(fetchAndUpdateSingleRequest);
    useEffect(() => { fetchAndUpdateSingleRequestRef.current = fetchAndUpdateSingleRequest; }, [fetchAndUpdateSingleRequest]);
    const getDraftKeyRef = useRef(getDraftKey);
    useEffect(() => { getDraftKeyRef.current = getDraftKey; }, [getDraftKey]);
    const getDefaultTabRef = useRef(getDefaultTab);
    useEffect(() => { getDefaultTabRef.current = getDefaultTab; }, [getDefaultTab]);
    const addNotificationRef = useRef(addNotification);
    useEffect(() => { addNotificationRef.current = addNotification; }, [addNotification]);

    // --- SERVER-FIRST INITIAL DATA LOADER ---
    useEffect(() => {
        if (!selectedRequestId) return;

        let isCancelled = false;
        setIsFetchingRequest(true);
        setIsInitialDataLoaded(false);

        const initData = async () => {
            try {
                // 1. Always fetch full authoritative request data from server first
                const serverReq = await fetchAndUpdateSingleRequestRef.current(selectedRequestId);
                if (isCancelled || !isMounted.current) return;

                // 2. Check for any locally unsaved draft items
                const draftStr = localStorage.getItem(getDraftKeyRef.current(selectedRequestId));
                let draft: any = null;
                if (draftStr) {
                    try { draft = JSON.parse(draftStr); } catch (e) {}
                }

                const serverGeneral = (serverReq?.general_notes || []);
                const serverCategories = (serverReq?.category_notes || {});
                const serverFindings = (serverReq?.structured_findings || []);
                const serverMemos = (serverReq?.voice_memos || {});
                const serverLogs = (serverReq?.activity_log || []);

                let finalGeneral = [...serverGeneral];
                let finalCategories = { ...serverCategories };
                let finalFindings = [...serverFindings];

                // Merge only genuinely unsaved local draft items and register them as pending upserts
                if (draft?.generalNotes) {
                    const unsaved = (draft.generalNotes as Note[]).filter((n: Note) => n.status === 'saving' || n.status === 'error');
                    unsaved.forEach((un: Note) => {
                        if (!finalGeneral.some(sn => sn.id === un.id)) {
                            finalGeneral.push(un);
                            pendingNoteUpsertsRef.current.set(un.id, { sectionId: 'general', note: un, ts: Date.now() });
                            recentlyAddedNoteIdsRef.current.set(un.id, Date.now());
                        }
                    });
                }

                if (draft?.categoryNotes) {
                    for (const catId in draft.categoryNotes) {
                        const unsaved = (draft.categoryNotes[catId] as Note[]).filter((n: Note) => n.status === 'saving' || n.status === 'error');
                        if (!finalCategories[catId]) finalCategories[catId] = [];
                        unsaved.forEach((un: Note) => {
                            if (!finalCategories[catId].some((sn: Note) => sn.id === un.id)) {
                                finalCategories[catId].push(un);
                                pendingNoteUpsertsRef.current.set(un.id, { sectionId: catId, note: un, ts: Date.now() });
                                recentlyAddedNoteIdsRef.current.set(un.id, Date.now());
                            }
                        });
                    }
                }

                if (draft?.structuredFindings) {
                    const unsaved = (draft.structuredFindings as StructuredFinding[]).filter((f: StructuredFinding) => f.status === 'saving' || f.status === 'error');
                    const findingsMap = new Map();
                    serverFindings.forEach((f: StructuredFinding) => findingsMap.set(f.findingId, f));
                    unsaved.forEach((f: StructuredFinding) => {
                        if (!findingsMap.has(f.findingId)) {
                            recentlyAddedFindingIdsRef.current.set(f.findingId, Date.now());
                            pendingFindingUpsertsRef.current.set(f.findingId, { finding: f, ts: Date.now() });
                            findingsMap.set(f.findingId, f);
                        }
                    });
                    finalFindings = Array.from(findingsMap.values());
                }

                const hasRestoredUnsaved =
                    pendingNoteUpsertsRef.current.size > 0 ||
                    pendingFindingUpsertsRef.current.size > 0 ||
                    finalGeneral.some(n => n.status === 'saving' || n.status === 'error') ||
                    Object.values(finalCategories).some(arr => (arr || []).some(n => n.status === 'saving' || n.status === 'error')) ||
                    finalFindings.some(f => f.status === 'saving' || f.status === 'error');

                inspectionDataRef.current = {
                    generalNotes: finalGeneral,
                    categoryNotes: finalCategories,
                    structuredFindings: finalFindings,
                    voiceMemos: serverMemos,
                    activityLog: serverLogs
                };

                setGeneralNotes(finalGeneral);
                setCategoryNotes(finalCategories);
                setStructuredFindings(finalFindings);
                setVoiceMemos(serverMemos);
                setActivityLog(serverLogs);

                if (serverReq?.inspection_data?.field_tested_categories) {
                    setFieldTestedCategories(serverReq.inspection_data.field_tested_categories);
                }

                const defTab = getDefaultTabRef.current();
                setActiveTab(defTab);
                setActiveFindingGroup(null);
                setCategorySubTab('main');
                setIsFindingsSectionOpen(true);
                const initialTabs = new Set(['general', 'categories', 'gallery']);
                loadedTabsRef.current = initialTabs;
                setLoadedTabs(initialTabs);
                isInitialDataLoadedRef.current = true;
                setIsInitialDataLoaded(true);
                setHasUnsavedChanges(hasRestoredUnsaved);
                hasUnsavedChangesRef.current = hasRestoredUnsaved;

                prevRequestRef.current = serverReq || latestRequestRef.current;
                if (serverReq) latestRequestRef.current = serverReq;

                if (hasRestoredUnsaved) {
                    window.setTimeout(() => {
                        if (isMounted.current && performSaveRef.current) {
                            performSaveRef.current().catch(() => {});
                        }
                    }, 500);
                }
            } catch (err) {
                console.error("Failed to load initial request data from server:", err);
                const draftStr = localStorage.getItem(getDraftKeyRef.current(selectedRequestId));
                if (draftStr && isMounted.current) {
                    try {
                        const draft = JSON.parse(draftStr);
                        if (draft.generalNotes) setGeneralNotes(draft.generalNotes);
                        if (draft.categoryNotes) setCategoryNotes(draft.categoryNotes);
                        if (draft.structuredFindings) setStructuredFindings(draft.structuredFindings);
                        setLoadedTabs(new Set(['general', 'categories', 'gallery']));
                        setIsInitialDataLoaded(true);
                        addNotificationRef.current({
                            title: 'تنبيه الاتصال',
                            message: 'فشل الاتصال بالسحابة. يتم عرض نسخة المسودة المحفوظة محلياً.',
                            type: 'info'
                        });
                    } catch (e) {}
                } else {
                    addNotificationRef.current({
                        title: 'خطأ',
                        message: 'فشل تحميل بيانات الطلب من السيرفر. يرجى التحقق من الاتصال.',
                        type: 'error'
                    });
                }
            } finally {
                if (!isCancelled && isMounted.current) {
                    setIsFetchingRequest(false);
                }
            }
        };

        initData();

        return () => {
            isCancelled = true;
        };
    }, [selectedRequestId]);

    // --- BACKGROUND / PROP SYNC EFFECT ---
    useEffect(() => {
        if (!request || !prevRequestRef.current) return;
        const prev = prevRequestRef.current;
        if (request.id !== prev.id) return;

        // Detect changes even if a lean broadcast bumped updated_at before full postgres_changes arrived
        const hasMetadataOrContentChange =
            (request.updated_at && prev.updated_at !== request.updated_at) ||
            prev.status !== request.status ||
            prev.general_notes !== request.general_notes ||
            prev.category_notes !== request.category_notes ||
            prev.structured_findings !== request.structured_findings ||
            prev.voice_memos !== request.voice_memos ||
            prev.activity_log !== request.activity_log;

        if (hasMetadataOrContentChange) {
            prevRequestRef.current = request;
            handleServerUpdate(request, { skipContextSync: true });
        }
    }, [request, handleServerUpdate]);

    const client = clients.find(c => c.id === request?.client_id);
    const car = cars.find(c => c.id === request?.car_id);
    const carModel = car ? carModels.find(m => m.id === car?.model_id) : undefined;
    const carMake = car ? carMakes.find(m => m.id === car?.make_id) : undefined;

    const carDetails = useMemo(() => {
        if (request?.car_snapshot) {
            return {
                makeNameEn: request.car_snapshot.make_en,
                modelNameEn: request.car_snapshot.model_en,
                makeNameAr: request.car_snapshot.make_ar,
                modelNameAr: request.car_snapshot.model_ar,
                year: request.car_snapshot.year,
            };
        }
        return {
            makeNameEn: carMake?.name_en || 'غير معروف',
            modelNameEn: carModel?.name_en || 'غير معروف',
            makeNameAr: carMake?.name_ar || 'غير معروف',
            modelNameAr: carModel?.name_ar || 'غير معروف',
            year: car?.year,
        };
    }, [request?.car_snapshot, car, carMake, carModel]);

    const handleAddNote = useCallback(async (noteData: { text: string; file: File | null; color: HighlightColor | null; stage?: 'workshop' | 'field'; isFieldNote?: boolean }) => {
        if (isLocked || !authUser) return;

        const runAddNote = async () => {
            // Mark interaction to pause sync
            lastInteractionRef.current = Date.now();

            const isGeneral = activeTab === 'general-notes';
            const categoryId = isGeneral ? 'general' : activeTab;

            const noteId = uuidv4();
            const nowTs = Date.now();
            recentlyAddedNoteIdsRef.current.set(noteId, nowTs);
            deletedNoteIdsRef.current.delete(noteId);
            pendingNoteDeletesRef.current.delete(noteId);

            const { text, file, color } = noteData;
            const isFieldConfiguredForCat = !isGeneral && !!settings.reportSettings.categoryFieldNotesEnabled?.[categoryId];
            const isField = isFieldConfiguredForCat && (noteData.isFieldNote ?? (noteData.stage === 'field' || activeNoteStage === 'field'));
            const noteStage: 'workshop' | 'field' = isField ? 'field' : 'workshop';

            // Optimistic UI update
            const previewUrl = file ? URL.createObjectURL(file) : undefined;
            const placeholderNote: Note = {
                id: noteId,
                text,
                originalText: text, // Store original text for formalization
                image: previewUrl,
                status: 'saving',
                authorId: authUser.id,
                authorName: authUser.name,
                highlightColor: color || undefined,
                displayTranslation: { lang: 'ar', isActive: false }, // Default to Arabic, inactive
                categoryId: categoryId,
                stage: noteStage,
                isFieldNote: isField,
                localFile: file || undefined // Store file locally for retry
            };

            pendingNoteUpsertsRef.current.set(noteId, { sectionId: categoryId, note: placeholderNote, ts: nowTs });
            setHasUnsavedChanges(true);
            hasUnsavedChangesRef.current = true;

            if (isGeneral) {
                inspectionDataRef.current.generalNotes = [...inspectionDataRef.current.generalNotes, placeholderNote];
                setGeneralNotes(prev => [...prev, placeholderNote]);
            } else {
                inspectionDataRef.current.categoryNotes = {
                    ...inspectionDataRef.current.categoryNotes,
                    [categoryId]: [...(inspectionDataRef.current.categoryNotes[categoryId] || []), placeholderNote]
                };
                setCategoryNotes(prev => ({ ...prev, [categoryId]: [...(prev[categoryId] || []), placeholderNote] }));
            }

            scrollToBottom();

            if (file) {
                trackDataTransfer(file.size);
            }

            try {
                let imageUrl: string | undefined = undefined;
                if (file) {
                    const timestamp = Date.now();
                    const customFileName = `Req-${request.request_number}_Colored_${timestamp}_1`;
                    imageUrl = await uploadImage(file, 'note_images', 'colored_attachments', customFileName);
                }

                if (previewUrl && imageUrl !== previewUrl) {
                    URL.revokeObjectURL(previewUrl);
                }

                const categoryName = isGeneral ? 'عامة' : customFindingCategories.find(c => c.id === categoryId)?.name || 'غير معروف';
                const actionName = isGeneral ? 'إضافة ملاحظة عامة' : isField ? 'إضافة ملاحظة ميدانية' : 'إضافة ملاحظة فنية';
                addActivityLogEntry(actionName, `"${text}"${isGeneral ? '' : ` في قسم "${categoryName}"${isField ? ' (ميداني)' : ' (ورشة)'}`}`, imageUrl, noteId);

                // Update to saved state with real image URL
                const finalNote: Note = { ...placeholderNote, image: imageUrl, status: 'saving', localFile: undefined };
                pendingNoteUpsertsRef.current.set(noteId, { sectionId: categoryId, note: finalNote, ts: Date.now() });
                recentlyAddedNoteIdsRef.current.set(noteId, Date.now());

                if (isGeneral) {
                    inspectionDataRef.current.generalNotes = inspectionDataRef.current.generalNotes.map(n => n.id === noteId ? finalNote : n);
                } else {
                    inspectionDataRef.current.categoryNotes = {
                        ...inspectionDataRef.current.categoryNotes,
                        [categoryId]: (inspectionDataRef.current.categoryNotes[categoryId] || []).map(n => n.id === noteId ? finalNote : n)
                    };
                }

                if (isMounted.current) {
                    if (isGeneral) {
                        setGeneralNotes(prev => prev.map(n => n.id === noteId ? finalNote : n));
                    } else {
                        setCategoryNotes(prev => ({ ...prev, [categoryId]: (prev[categoryId] || []).map(n => n.id === noteId ? finalNote : n) }));
                    }
                    scrollToBottom();
                }

                debouncedSave();

            } catch (error) {
                console.error("Failed to add note:", error);
                addNotification({ title: 'خطأ في الشبكة', message: 'فشل حفظ الملاحظة. تم حفظها محلياً، يمكنك إعادة المحاولة عند توفر النت.', type: 'error' });

                const errorNote: Note = { ...placeholderNote, status: 'error', localFile: file || undefined };
                pendingNoteUpsertsRef.current.set(noteId, { sectionId: categoryId, note: errorNote, ts: Date.now() });

                if (isGeneral) {
                    inspectionDataRef.current.generalNotes = inspectionDataRef.current.generalNotes.map(n => n.id === noteId ? errorNote : n);
                } else {
                    inspectionDataRef.current.categoryNotes = {
                        ...inspectionDataRef.current.categoryNotes,
                        [categoryId]: (inspectionDataRef.current.categoryNotes[categoryId] || []).map(n => n.id === noteId ? errorNote : n)
                    };
                }

                if (isMounted.current) {
                    if (isGeneral) {
                        setGeneralNotes(prev => prev.map(n => n.id === noteId ? errorNote : n));
                    } else {
                        setCategoryNotes(prev => ({ ...prev, [categoryId]: (prev[categoryId] || []).map(n => n.id === noteId ? errorNote : n) }));
                    }
                }
            }
        };

        const task = runAddNote();
        inFlightAddNotePromisesRef.current.add(task);
        try {
            await task;
        } finally {
            inFlightAddNotePromisesRef.current.delete(task);
        }
    }, [isLocked, authUser, activeTab, activeNoteStage, customFindingCategories, addActivityLogEntry, debouncedSave, trackDataTransfer, uploadImage, addNotification, scrollToBottom, settings.reportSettings.categoryFieldNotesEnabled, request?.request_number, setHasUnsavedChanges]);

    const handleToggleNoteStage = (categoryId: string, noteId: string) => {
        if (isLocked) return;
        lastInteractionRef.current = Date.now();
        const catNotes = inspectionDataRef.current.categoryNotes[categoryId] || [];
        const targetNote = catNotes.find(n => n.id === noteId);
        if (!targetNote) return;

        const newIsField = !(targetNote.isFieldNote || targetNote.stage === 'field');
        const updatedNote: Note = {
            ...targetNote,
            isFieldNote: newIsField,
            stage: (newIsField ? 'field' : 'workshop') as 'workshop' | 'field',
            status: 'saving'
        };

        const nowTs = Date.now();
        pendingNoteUpsertsRef.current.set(noteId, { sectionId: categoryId, note: updatedNote, ts: nowTs });
        recentlyAddedNoteIdsRef.current.set(noteId, nowTs);
        pendingNoteDeletesRef.current.delete(noteId);
        deletedNoteIdsRef.current.delete(noteId);

        const updatedList = catNotes.map(n => n.id === noteId ? updatedNote : n);
        inspectionDataRef.current.categoryNotes = {
            ...inspectionDataRef.current.categoryNotes,
            [categoryId]: updatedList
        };
        setCategoryNotes(prev => ({
            ...prev,
            [categoryId]: (prev[categoryId] || []).map(n => n.id === noteId ? updatedNote : n)
        }));

        const catName = customFindingCategories.find(c => c.id === categoryId)?.name || 'القسم';
        const fieldTitle = settings.reportSettings.categoryFieldNotesTitles?.[categoryId] || 'ميداني';
        addActivityLogEntry(
            'تعديل تصنيف ملاحظة',
            `تم نقل الملاحظة "${targetNote.text.substring(0, 30)}..." في قسم "${catName}" إلى (${newIsField ? fieldTitle : 'فحص فني'})`,
            targetNote.image,
            noteId
        );
        debouncedSave();
        addNotification({ title: 'تم النقل', message: 'تم نقل تصنيف الملاحظة بنجاح.', type: 'success' });
    };

    const handleSetNoteStage = (categoryId: string, noteId: string, newStage: 'workshop' | 'field') => {
        if (isLocked) return;
        lastInteractionRef.current = Date.now();
        const catNotes = inspectionDataRef.current.categoryNotes[categoryId] || [];
        const targetNote = catNotes.find(n => n.id === noteId);
        if (!targetNote) return;

        const currentStage = (targetNote.isFieldNote || targetNote.stage === 'field') ? 'field' : 'workshop';
        if (currentStage === newStage) {
            setColorPickerOpenFor(null);
            return;
        }

        const isField = newStage === 'field';
        const updatedNote: Note = {
            ...targetNote,
            isFieldNote: isField,
            stage: newStage,
            status: 'saving'
        };

        const nowTs = Date.now();
        pendingNoteUpsertsRef.current.set(noteId, { sectionId: categoryId, note: updatedNote, ts: nowTs });
        recentlyAddedNoteIdsRef.current.set(noteId, nowTs);
        pendingNoteDeletesRef.current.delete(noteId);
        deletedNoteIdsRef.current.delete(noteId);

        const updatedList = catNotes.map(n => n.id === noteId ? updatedNote : n);
        inspectionDataRef.current.categoryNotes = {
            ...inspectionDataRef.current.categoryNotes,
            [categoryId]: updatedList
        };
        setCategoryNotes(prev => ({
            ...prev,
            [categoryId]: (prev[categoryId] || []).map(n => n.id === noteId ? updatedNote : n)
        }));

        const catName = customFindingCategories.find(c => c.id === categoryId)?.name || 'القسم';
        const fieldTitle = settings.reportSettings.categoryFieldNotesTitles?.[categoryId] || 'ميداني';
        addActivityLogEntry(
            'تعديل تصنيف ملاحظة',
            `تم نقل الملاحظة "${targetNote.text.substring(0, 30)}..." في قسم "${catName}" إلى (${isField ? fieldTitle : 'فحص فني'})`,
            targetNote.image,
            noteId
        );
        debouncedSave();
        setColorPickerOpenFor(null);
        addNotification({ title: 'تم النقل', message: 'تم نقل الملاحظة بنجاح.', type: 'success' });
    };

    const handleDeleteNotesByStage = (categoryId: string, stage: 'workshop' | 'field') => {
        if (isLocked) return;
        const fieldTitle = settings.reportSettings.categoryFieldNotesTitles?.[categoryId] || 'الملاحظات الميدانية (تجربة الطريق)';
        const stageLabel = stage === 'field' ? fieldTitle : 'الملاحظات الفنية (الورشة)';
        showConfirmModal({
            title: `حذف ${stageLabel}`,
            message: `هل أنت متأكد من حذف جميع ${stageLabel} في هذا القسم؟ لا يمكن التراجع عن هذا الإجراء.`,
            icon: 'warning',
            onConfirm: async () => {
                lastInteractionRef.current = Date.now();
                if (debounceTimeoutRef.current) {
                    clearTimeout(debounceTimeoutRef.current);
                    debounceTimeoutRef.current = null;
                }
                const prevCategoryNotes = inspectionDataRef.current.categoryNotes;
                const prevLogs = inspectionDataRef.current.activityLog;
                const catNotes = prevCategoryNotes[categoryId] || [];
                const notesToDelete = catNotes.filter(n => (stage === 'field' ? (n.isFieldNote || n.stage === 'field') : (!n.isFieldNote && n.stage !== 'field')));
                if (notesToDelete.length === 0) return;

                const deletedIds = notesToDelete.map(n => n.id);
                const nowTs = Date.now();
                deletedIds.forEach(id => {
                    pendingNoteDeletesRef.current.set(id, { ts: nowTs, saved: false });
                    deletedNoteIdsRef.current.set(id, nowTs);
                    pendingNoteUpsertsRef.current.delete(id);
                    recentlyAddedNoteIdsRef.current.delete(id);
                });

                const remainingNotes = catNotes.filter(n => (stage === 'field' ? (!n.isFieldNote && n.stage !== 'field') : (n.isFieldNote || n.stage === 'field')));
                const newCatNotes = { ...prevCategoryNotes };
                if (remainingNotes.length > 0) {
                    newCatNotes[categoryId] = remainingNotes;
                } else {
                    delete newCatNotes[categoryId];
                }
                inspectionDataRef.current.categoryNotes = newCatNotes;
                setCategoryNotes(newCatNotes);

                const catName = customFindingCategories.find(c => c.id === categoryId)?.name || 'القسم';
                const newLog = createActivityLog(`حذف ${stageLabel}`, `تم حذف جميع ${stageLabel} في قسم "${catName}"`);
                const nextLogs = newLog ? [newLog, ...prevLogs] : prevLogs;
                if (newLog) {
                    inspectionDataRef.current.activityLog = nextLogs;
                    setActivityLog(nextLogs);
                }

                try {
                    await performSave(false, undefined, { deletedNoteIds: deletedIds, activityLog: nextLogs });
                    notesToDelete.forEach(n => {
                        if (n.image) deleteImage(n.image).catch(() => {});
                    });
                    addNotification({ title: 'نجاح', message: `تم حذف جميع ${stageLabel}.`, type: 'success' });
                } catch (err) {
                    console.error("Failed to delete notes by stage:", err);
                    deletedIds.forEach(id => {
                        pendingNoteDeletesRef.current.delete(id);
                        deletedNoteIdsRef.current.delete(id);
                    });
                    inspectionDataRef.current.categoryNotes = prevCategoryNotes;
                    inspectionDataRef.current.activityLog = prevLogs;
                    if (isMounted.current) {
                        setCategoryNotes(prevCategoryNotes);
                        setActivityLog(prevLogs);
                    }
                    addNotification({ title: 'خطأ', message: `فشل حذف ${stageLabel}.`, type: 'error' });
                }
            }
        });
    };

    const handleSetFieldTestStatus = useCallback(async (categoryId: string, status: 'tested_clear' | 'not_tested' | null) => {
        if (isLocked) return;
        lastInteractionRef.current = Date.now();
        setFieldTestedCategories(prev => ({ ...prev, [categoryId]: status || false }));

        const fieldTitle = settings.reportSettings.categoryFieldNotesTitles?.[categoryId] || 'ميداني';
        const catName = customFindingCategories.find(c => c.id === categoryId)?.name || 'القسم';
        const logAction = status === 'tested_clear'
            ? `تم تأكيد إتمام ${fieldTitle} (سليمة بدون ملاحظات)`
            : status === 'not_tested'
            ? `تم تحديد قسم ${fieldTitle} بـ (بدون تجربة ميدانية)`
            : `تم إلغاء حالة ${fieldTitle}`;

        addActivityLogEntry('تعديل فحص التجربة الميدانية', `${logAction} في قسم "${catName}"`);

        try {
            const currentReq = latestRequestRef.current;
            if (currentReq) {
                const currentInspectionData = currentReq.inspection_data || {};
                const nextFieldTested = { ...(currentInspectionData.field_tested_categories || {}), [categoryId]: status };
                const updatedRequest: Partial<InspectionRequest> & { id: string } = {
                    id: currentReq.id,
                    inspection_data: {
                        ...currentInspectionData,
                        field_tested_categories: nextFieldTested
                    },
                    updated_at: new Date().toISOString()
                };
                await updateRequest(updatedRequest);
                addNotification({
                    title: status === 'tested_clear' ? 'تم تأكيد التجربة' : status === 'not_tested' ? 'بدون تجربة ميدانية' : 'تم الإلغاء',
                    message: logAction,
                    type: 'success'
                });
            }
        } catch (e) {
            console.error("Failed to update field tested status:", e);
        }
    }, [isLocked, settings, customFindingCategories, addActivityLogEntry, updateRequest, addNotification]);

    const handleRemoveGeneralNote = async (idToRemove: string) => {
        if (isLocked) return;
        if (deletingNoteIds.has(idToRemove) || !request) return;

        const prevGeneralNotes = inspectionDataRef.current.generalNotes;
        const prevLogs = inspectionDataRef.current.activityLog;
        const noteToDelete = prevGeneralNotes.find(note => note.id === idToRemove);
        if (!noteToDelete) return;

        const nowTs = Date.now();
        lastInteractionRef.current = nowTs;
        pendingNoteDeletesRef.current.set(idToRemove, { ts: nowTs, saved: false });
        deletedNoteIdsRef.current.set(idToRemove, nowTs);
        pendingNoteUpsertsRef.current.delete(idToRemove);
        recentlyAddedNoteIdsRef.current.delete(idToRemove);

        setDeletingNoteIds(prev => new Set(prev).add(idToRemove));

        try {
            if (debounceTimeoutRef.current) {
                clearTimeout(debounceTimeoutRef.current);
                debounceTimeoutRef.current = null;
            }

            const newGeneralNotes = prevGeneralNotes.filter(note => note.id !== idToRemove);
            inspectionDataRef.current.generalNotes = newGeneralNotes;
            const newLog = createActivityLog('حذف ملاحظة عامة', `"${noteToDelete.text}"`, noteToDelete.image);
            const newActivityLog = newLog ? [newLog, ...prevLogs] : prevLogs;
            inspectionDataRef.current.activityLog = newActivityLog;

            if (isMounted.current) {
                setGeneralNotes(newGeneralNotes);
                setActivityLog(newActivityLog);
            }

            await performSave(false, undefined, { deletedNoteIds: [idToRemove], activityLog: newActivityLog });

            if (noteToDelete.image) {
                trackDataTransfer(200);
                deleteImage(noteToDelete.image).catch(err => {
                    console.error("Failed to delete image from storage", err);
                });
            }

        } catch (error) {
            console.error("Deletion failed:", error);
            pendingNoteDeletesRef.current.delete(idToRemove);
            deletedNoteIdsRef.current.delete(idToRemove);
            inspectionDataRef.current.generalNotes = prevGeneralNotes;
            inspectionDataRef.current.activityLog = prevLogs;
            if (isMounted.current) {
                setGeneralNotes(prevGeneralNotes);
                setActivityLog(prevLogs);
            }
            addNotification({ title: 'خطأ', message: 'فشل حذف الملاحظة.', type: 'error' });
        } finally {
            if (isMounted.current) {
                setDeletingNoteIds(prev => {
                    const newSet = new Set(prev);
                    newSet.delete(idToRemove);
                    return newSet;
                });
            }
        }
    };

    const handleDeleteAllGeneralNotes = () => {
        if (isLocked) return;
        const currentGeneral = inspectionDataRef.current.generalNotes;
        const visibleNotes = currentGeneral.filter(n => n.text !== '__HANDWRITTEN_REPORT_TRUE__');
        if (visibleNotes.length === 0) return;
        showConfirmModal({
            title: 'حذف جميع الملاحظات العامة',
            message: 'هل أنت متأكد من حذف جميع الملاحظات العامة؟ لا يمكن التراجع عن هذا الإجراء.',
            onConfirm: async () => {
                if (!request) return;

                const prevGeneralNotes = inspectionDataRef.current.generalNotes;
                const prevLogs = inspectionDataRef.current.activityLog;
                const toDelete = prevGeneralNotes.filter(n => n.text !== '__HANDWRITTEN_REPORT_TRUE__');
                const deletedIds = toDelete.map(n => n.id);
                if (deletedIds.length === 0) return;

                const nowTs = Date.now();
                lastInteractionRef.current = nowTs;
                if (debounceTimeoutRef.current) {
                    clearTimeout(debounceTimeoutRef.current);
                    debounceTimeoutRef.current = null;
                }

                deletedIds.forEach(id => {
                    pendingNoteDeletesRef.current.set(id, { ts: nowTs, saved: false });
                    deletedNoteIdsRef.current.set(id, nowTs);
                    pendingNoteUpsertsRef.current.delete(id);
                    recentlyAddedNoteIdsRef.current.delete(id);
                });

                const newLog = createActivityLog('حذف جماعي', 'تم حذف جميع الملاحظات العامة');
                const newActivityLog = newLog ? [newLog, ...prevLogs] : prevLogs;
                const sysNotes = prevGeneralNotes.filter(n => n.text === '__HANDWRITTEN_REPORT_TRUE__');

                inspectionDataRef.current.generalNotes = sysNotes;
                inspectionDataRef.current.activityLog = newActivityLog;
                if (isMounted.current) {
                    setGeneralNotes(sysNotes);
                    setActivityLog(newActivityLog);
                }

                try {
                    await performSave(false, undefined, { deletedNoteIds: deletedIds, activityLog: newActivityLog });
                    toDelete.forEach(n => {
                        if (n.image) deleteImage(n.image).catch(() => {});
                    });
                    addNotification({ title: 'نجاح', message: 'تم حذف جميع الملاحظات العامة.', type: 'success' });
                } catch (e) {
                    deletedIds.forEach(id => {
                        pendingNoteDeletesRef.current.delete(id);
                        deletedNoteIdsRef.current.delete(id);
                    });
                    inspectionDataRef.current.generalNotes = prevGeneralNotes;
                    inspectionDataRef.current.activityLog = prevLogs;
                    if (isMounted.current) {
                        setGeneralNotes(prevGeneralNotes);
                        setActivityLog(prevLogs);
                    }
                    addNotification({ title: 'خطأ', message: 'فشل الحذف الجماعي.', type: 'error' });
                }
            }
        });
    };

    const handleRemoveCategoryNote = async (categoryId: string, idToRemove: string) => {
        if (isLocked) return;
        if (deletingNoteIds.has(idToRemove) || !request) return;

        const prevCategoryNotes = inspectionDataRef.current.categoryNotes;
        const prevLogs = inspectionDataRef.current.activityLog;
        const notesForCategory = prevCategoryNotes[categoryId] || [];
        const noteToDelete = notesForCategory.find(note => note.id === idToRemove);
        if (!noteToDelete) return;

        const nowTs = Date.now();
        lastInteractionRef.current = nowTs;
        pendingNoteDeletesRef.current.set(idToRemove, { ts: nowTs, saved: false });
        deletedNoteIdsRef.current.set(idToRemove, nowTs);
        pendingNoteUpsertsRef.current.delete(idToRemove);
        recentlyAddedNoteIdsRef.current.delete(idToRemove);

        setDeletingNoteIds(prev => new Set(prev).add(idToRemove));

        try {
            if (debounceTimeoutRef.current) {
                clearTimeout(debounceTimeoutRef.current);
                debounceTimeoutRef.current = null;
            }

            const newNotesForCategory = notesForCategory.filter(note => note.id !== idToRemove);
            const newCategoryNotes = { ...prevCategoryNotes };
            if (newNotesForCategory.length > 0) {
                newCategoryNotes[categoryId] = newNotesForCategory;
            } else {
                delete newCategoryNotes[categoryId];
            }
            inspectionDataRef.current.categoryNotes = newCategoryNotes;

            const categoryName = customFindingCategories.find(c => c.id === categoryId)?.name || 'غير معروف';
            const newLog = createActivityLog('حذف ملاحظة', `"${noteToDelete.text}" من قسم "${categoryName}"`, noteToDelete.image);
            const newActivityLog = newLog ? [newLog, ...prevLogs] : prevLogs;
            inspectionDataRef.current.activityLog = newActivityLog;

            if (isMounted.current) {
                setCategoryNotes(newCategoryNotes);
                setActivityLog(newActivityLog);
            }

            await performSave(false, undefined, { deletedNoteIds: [idToRemove], activityLog: newActivityLog });

            if (noteToDelete.image) {
                trackDataTransfer(200);
                deleteImage(noteToDelete.image).catch(err => {
                    console.error("Failed to delete image from storage", err);
                });
            }

        } catch (error) {
            console.error("Deletion failed:", error);
            pendingNoteDeletesRef.current.delete(idToRemove);
            deletedNoteIdsRef.current.delete(idToRemove);
            inspectionDataRef.current.categoryNotes = prevCategoryNotes;
            inspectionDataRef.current.activityLog = prevLogs;
            if (isMounted.current) {
                setCategoryNotes(prevCategoryNotes);
                setActivityLog(prevLogs);
            }
            addNotification({ title: 'خطأ', message: 'فشل حذف الملاحظة.', type: 'error' });
        } finally {
            if (isMounted.current) {
                setDeletingNoteIds(prev => {
                    const newSet = new Set(prev);
                    newSet.delete(idToRemove);
                    return newSet;
                });
            }
        }
    };

    const handleDeleteAllCategoryNotes = (categoryId: string) => {
        if (isLocked) return;
        const currentCategoryList = inspectionDataRef.current.categoryNotes[categoryId] || [];
        if (currentCategoryList.length === 0) return;
        showConfirmModal({
            title: 'حذف جميع الملاحظات في هذا القسم',
            message: 'هل أنت متأكد من حذف جميع الملاحظات في هذا القسم؟',
            onConfirm: async () => {
                if (!request) return;

                const prevCategoryNotes = inspectionDataRef.current.categoryNotes;
                const prevLogs = inspectionDataRef.current.activityLog;
                const toDelete = prevCategoryNotes[categoryId] || [];
                const deletedIds = toDelete.map(n => n.id);
                if (deletedIds.length === 0) return;

                const nowTs = Date.now();
                lastInteractionRef.current = nowTs;
                if (debounceTimeoutRef.current) {
                    clearTimeout(debounceTimeoutRef.current);
                    debounceTimeoutRef.current = null;
                }

                deletedIds.forEach(id => {
                    pendingNoteDeletesRef.current.set(id, { ts: nowTs, saved: false });
                    deletedNoteIdsRef.current.set(id, nowTs);
                    pendingNoteUpsertsRef.current.delete(id);
                    recentlyAddedNoteIdsRef.current.delete(id);
                });

                const categoryName = customFindingCategories.find(c => c.id === categoryId)?.name || 'غير معروف';
                const newLog = createActivityLog('حذف جماعي', `تم حذف جميع الملاحظات من قسم "${categoryName}"`);
                const newActivityLog = newLog ? [newLog, ...prevLogs] : prevLogs;

                const newCategoryNotes = { ...prevCategoryNotes };
                delete newCategoryNotes[categoryId];
                inspectionDataRef.current.categoryNotes = newCategoryNotes;
                inspectionDataRef.current.activityLog = newActivityLog;

                if (isMounted.current) {
                    setCategoryNotes(newCategoryNotes);
                    setActivityLog(newActivityLog);
                }

                try {
                    await performSave(false, undefined, { deletedNoteIds: deletedIds, activityLog: newActivityLog });
                    toDelete.forEach(n => {
                        if (n.image) deleteImage(n.image).catch(() => {});
                    });
                    addNotification({ title: 'نجاح', message: 'تم حذف جميع ملاحظات القسم.', type: 'success' });
                } catch (e) {
                    deletedIds.forEach(id => {
                        pendingNoteDeletesRef.current.delete(id);
                        deletedNoteIdsRef.current.delete(id);
                    });
                    inspectionDataRef.current.categoryNotes = prevCategoryNotes;
                    inspectionDataRef.current.activityLog = prevLogs;
                    if (isMounted.current) {
                        setCategoryNotes(prevCategoryNotes);
                        setActivityLog(prevLogs);
                    }
                    addNotification({ title: 'خطأ', message: 'فشل الحذف الجماعي.', type: 'error' });
                }
            }
        });
    }

    const openEditNoteModal = (note: Note, categoryId: string | 'general') => {
        if (isLocked) return;
        setEditingNote({ note, categoryId });
        const isField = !!(note.isFieldNote || note.stage === 'field');
        setModalNoteData({
            text: note.text,
            image: note.image || null,
            highlightColor: note.highlightColor || null,
            targetCategoryId: categoryId,
            stage: isField ? 'field' : 'workshop'
        });
        setModalNoteFile(null);
        setIsEditNoteModalOpen(true);
    };

    const handleHighlightColorChange = (noteId: string, categoryId: string | 'general', color: HighlightColor | null) => {
        if (isLocked) return;

        lastInteractionRef.current = Date.now();
        const notesList = categoryId === 'general'
            ? inspectionDataRef.current.generalNotes
            : (inspectionDataRef.current.categoryNotes[categoryId] || []);
        const originalNote = notesList.find(n => n.id === noteId);
        if (!originalNote) return;

        const updatedNote: Note = {
            ...originalNote,
            highlightColor: color === null ? undefined : color,
            status: 'saving'
        };

        const nowTs = Date.now();
        pendingNoteUpsertsRef.current.set(noteId, { sectionId: categoryId, note: updatedNote, ts: nowTs });
        recentlyAddedNoteIdsRef.current.set(noteId, nowTs);
        pendingNoteDeletesRef.current.delete(noteId);
        deletedNoteIdsRef.current.delete(noteId);

        const updateLogic = (prevNotes: Note[]) => prevNotes.map(n => n.id === noteId ? updatedNote : n);

        if (categoryId === 'general') {
            inspectionDataRef.current.generalNotes = updateLogic(inspectionDataRef.current.generalNotes);
            setGeneralNotes(updateLogic);
        } else {
            inspectionDataRef.current.categoryNotes = {
                ...inspectionDataRef.current.categoryNotes,
                [categoryId]: updateLogic(inspectionDataRef.current.categoryNotes[categoryId] || [])
            };
            setCategoryNotes(prev => ({
                ...prev,
                [categoryId]: updateLogic(prev[categoryId] || [])
            }));
        }

        const oldColorName = originalNote.highlightColor ? highlightColors[originalNote.highlightColor].name : 'أبيض';
        const newColorName = color ? highlightColors[color].name : 'أبيض';
        const categoryName = categoryId === 'general' ? 'ملاحظات عامة' : customFindingCategories.find(c => c.id === categoryId)?.name || 'غير معروف';
        const details = `قام ${authUser.name} بتغيير لون الملاحظة "${originalNote.text.substring(0, 30)}..." من (${oldColorName}) إلى (${newColorName}) في قسم "${categoryName}"`;
        addActivityLogEntry('تلوين ملاحظة', details, undefined, noteId);

        debouncedSave();
        setColorPickerOpenFor(null);
    };

    const handleSaveEditedNote = async () => {
        if (isLocked) return;
        if (!editingNote) return;

        setIsUploading(true);

        const originalNote = editingNote.note;
        const { categoryId } = editingNote;

        if (modalNoteFile) trackDataTransfer(modalNoteFile.size);

        try {
            let finalImageUrl = modalNoteData.image || undefined;
            if (modalNoteFile) {
                const timestamp = Date.now();
                const customFileName = `Req-${request.request_number}_Colored_${timestamp}_Modal`;
                finalImageUrl = await uploadImage(modalNoteFile, 'note_images', 'colored_attachments', customFileName);
                if (originalNote.image && originalNote.image !== finalImageUrl) {
                    trackDataTransfer(200);
                    deleteImage(originalNote.image).catch(err => {
                        console.error("Failed to delete old image.", err);
                    });
                }
            } else if (originalNote.image && !modalNoteData.image) {
                trackDataTransfer(200);
                deleteImage(originalNote.image).catch(err => {
                    console.error("Failed to delete old image.", err);
                });
            }

            const targetCat = modalNoteData.targetCategoryId || categoryId;
            const categoryChanged = targetCat !== categoryId;
            const isFieldConfigured = targetCat !== 'general' && !!settings.reportSettings.categoryFieldNotesEnabled?.[targetCat];
            const isField = isFieldConfigured && modalNoteData.stage === 'field';
            const updatedNote: Note = {
                ...originalNote,
                text: modalNoteData.text,
                originalText: originalNote.originalText || originalNote.text,
                image: finalImageUrl,
                highlightColor: modalNoteData.highlightColor || undefined,
                categoryId: targetCat,
                stage: isField ? 'field' : 'workshop',
                isFieldNote: isField,
                status: 'saving'
            };

            const nowTs = Date.now();
            lastInteractionRef.current = nowTs;
            pendingNoteUpsertsRef.current.set(updatedNote.id, { sectionId: targetCat, note: updatedNote, ts: nowTs });
            recentlyAddedNoteIdsRef.current.set(updatedNote.id, nowTs);
            pendingNoteDeletesRef.current.delete(updatedNote.id);
            deletedNoteIdsRef.current.delete(updatedNote.id);

            const textChanged = originalNote.text !== modalNoteData.text;
            const imageChanged = originalNote.image !== finalImageUrl;
            const colorChanged = originalNote.highlightColor !== modalNoteData.highlightColor;
            const stageChanged = (originalNote.stage || (originalNote.isFieldNote ? 'field' : 'workshop')) !== modalNoteData.stage;

            if (!textChanged && !imageChanged && !colorChanged && !categoryChanged && !stageChanged) {
                setIsEditNoteModalOpen(false);
                setEditingNote(null);
                setIsUploading(false);
                return;
            }

            let logDetails = `تم تغيير النص القديم "${originalNote.text}" إلى النص الجديد "${modalNoteData.text}".`;
            if (imageChanged) {
                logDetails = `تم تغيير النص من "${originalNote.text}" إلى "${modalNoteData.text}" وتحديث الصورة.`;
            } else if (textChanged) {
                logDetails = `تم تغيير النص من "${originalNote.text}" إلى "${modalNoteData.text}" .`;
            } else {
                logDetails = `تم تحديث صورة الملاحظة "${modalNoteData.text}".`;
            }

            if (categoryChanged) {
                let newGeneralNotes = [...inspectionDataRef.current.generalNotes];
                let newCategoryNotes = { ...inspectionDataRef.current.categoryNotes };

                if (categoryId === 'general') {
                    newGeneralNotes = newGeneralNotes.filter(n => n.id !== originalNote.id);
                } else {
                    newCategoryNotes[categoryId] = (newCategoryNotes[categoryId] || []).filter(n => n.id !== originalNote.id);
                }

                if (targetCat === 'general') {
                    newGeneralNotes.push(updatedNote);
                } else {
                    newCategoryNotes[targetCat] = [...(newCategoryNotes[targetCat] || []), updatedNote];
                }

                inspectionDataRef.current.generalNotes = newGeneralNotes;
                inspectionDataRef.current.categoryNotes = newCategoryNotes;

                const fromName = categoryId === 'general' ? 'الملاحظات العامة' : customFindingCategories.find(c => c.id === categoryId)?.name || 'غير معروف';
                const toName = targetCat === 'general' ? 'الملاحظات العامة' : customFindingCategories.find(c => c.id === targetCat)?.name || 'غير معروف';
                const transferDetails = `${logDetails} وتم نقلها من قسم "${fromName}" إلى قسم "${toName}"`;

                const newLog = createActivityLog('تعديل ونقل ملاحظة', transferDetails, finalImageUrl, originalNote.id);
                const nextLogs = newLog ? [newLog, ...inspectionDataRef.current.activityLog] : inspectionDataRef.current.activityLog;
                if (newLog) {
                    inspectionDataRef.current.activityLog = nextLogs;
                }

                if (isMounted.current) {
                    setGeneralNotes(newGeneralNotes);
                    setCategoryNotes(newCategoryNotes);
                    if (newLog) setActivityLog(nextLogs);
                    setIsEditNoteModalOpen(false);
                    setEditingNote(null);
                }

                if (debounceTimeoutRef.current) {
                    clearTimeout(debounceTimeoutRef.current);
                    debounceTimeoutRef.current = null;
                }
                performSave(false, undefined, { activityLog: nextLogs }).catch(err => console.error("Failed to save moved note:", err));
            } else {
                if (categoryId === 'general') {
                    inspectionDataRef.current.generalNotes = inspectionDataRef.current.generalNotes.map(n => n.id === originalNote.id ? updatedNote : n);
                    if (isMounted.current) {
                        setGeneralNotes(prev => prev.map(n => n.id === originalNote.id ? updatedNote : n));
                    }
                    addActivityLogEntry('تعديل ملاحظة عامة', logDetails, finalImageUrl, originalNote.id);
                } else {
                    inspectionDataRef.current.categoryNotes = {
                        ...inspectionDataRef.current.categoryNotes,
                        [categoryId]: (inspectionDataRef.current.categoryNotes[categoryId] || []).map(n => n.id === originalNote.id ? updatedNote : n)
                    };
                    if (isMounted.current) {
                        setCategoryNotes(prev => ({ ...prev, [categoryId]: (prev[categoryId] || []).map(n => n.id === originalNote.id ? updatedNote : n) }));
                    }
                    const categoryName = customFindingCategories.find(c => c.id === categoryId)?.name || 'غير معروف';
                    addActivityLogEntry('تعديل ملاحظة', `${logDetails} في قسم "${categoryName}"`, finalImageUrl, originalNote.id);
                }

                if (isMounted.current) {
                    setIsEditNoteModalOpen(false);
                    setEditingNote(null);
                }
                debouncedSave();
            }

        } catch (error) {
            console.error("Edit failed:", error);
            addNotification({ title: 'خطأ في الشبكة', message: 'فشل حفظ التعديلات. تم الاحتفاظ بها محلياً للمحاولة لاحقاً.', type: 'error' });

            const errorNote: Note = {
                ...originalNote,
                text: modalNoteData.text,
                originalText: originalNote.originalText || originalNote.text,
                highlightColor: modalNoteData.highlightColor || undefined,
                status: 'error',
                localFile: modalNoteFile || undefined
            };
            pendingNoteUpsertsRef.current.set(originalNote.id, { sectionId: categoryId, note: errorNote, ts: Date.now() });

            if (categoryId === 'general') {
                inspectionDataRef.current.generalNotes = inspectionDataRef.current.generalNotes.map(n => n.id === originalNote.id ? errorNote : n);
            } else {
                inspectionDataRef.current.categoryNotes = {
                    ...inspectionDataRef.current.categoryNotes,
                    [categoryId]: (inspectionDataRef.current.categoryNotes[categoryId] || []).map(n => n.id === originalNote.id ? errorNote : n)
                };
            }

            if (isMounted.current) {
                if (categoryId === 'general') {
                    setGeneralNotes(prev => prev.map(n => n.id === originalNote.id ? errorNote : n));
                } else {
                    setCategoryNotes(prev => ({
                        ...prev, [categoryId]: (prev[categoryId] || []).map(n => n.id === originalNote.id ? errorNote : n)
                    }));
                }
                setIsEditNoteModalOpen(false);
                setEditingNote(null);
            }
        } finally {
            if (isMounted.current) setIsUploading(false);
        }
    };

    // --- Update Callbacks for Review Mode ---
    const handleUpdateNoteFromReview = useCallback((updatedNote: Note, categoryId: string | 'general') => {
        if (isLocked) return;
        const nowTs = Date.now();
        lastInteractionRef.current = nowTs;
        const savedNote: Note = {
            ...updatedNote,
            originalText: updatedNote.originalText || updatedNote.text,
            status: 'saving'
        };

        pendingNoteUpsertsRef.current.set(savedNote.id, { sectionId: categoryId, note: savedNote, ts: nowTs });
        recentlyAddedNoteIdsRef.current.set(savedNote.id, nowTs);
        pendingNoteDeletesRef.current.delete(savedNote.id);
        deletedNoteIdsRef.current.delete(savedNote.id);

        if (categoryId === 'general') {
            inspectionDataRef.current.generalNotes = inspectionDataRef.current.generalNotes.map(n => n.id === savedNote.id ? savedNote : n);
            setGeneralNotes(prev => prev.map(n => n.id === savedNote.id ? savedNote : n));
            addActivityLogEntry('تعديل ملاحظة عامة (مراجعة)', `تم تعديل النص إلى "${savedNote.text}"`, undefined, savedNote.id);
        } else {
            inspectionDataRef.current.categoryNotes = {
                ...inspectionDataRef.current.categoryNotes,
                [categoryId]: (inspectionDataRef.current.categoryNotes[categoryId] || []).map(n => n.id === savedNote.id ? savedNote : n)
            };
            setCategoryNotes(prev => ({
                ...prev,
                [categoryId]: (prev[categoryId] || []).map(n => n.id === savedNote.id ? savedNote : n)
            }));
            const categoryName = customFindingCategories.find(c => c.id === categoryId)?.name || 'غير معروف';
            addActivityLogEntry('تعديل ملاحظة (مراجعة)', `في قسم "${categoryName}" تم تعديل النص إلى "${savedNote.text}"`, undefined, savedNote.id);
        }
        debouncedSave();
    }, [addActivityLogEntry, customFindingCategories, debouncedSave, isLocked]);

    const handleUpdateFindingFromReview = useCallback((findingId: string, newValue: string) => {
        if (isLocked) return;
        const nowTs = Date.now();
        lastInteractionRef.current = nowTs;
        recentlyAddedFindingIdsRef.current.set(findingId, nowTs);
        deletedFindingIdsRef.current.delete(findingId);
        pendingFindingDeletesRef.current.delete(findingId);

        const existingFinding = inspectionDataRef.current.structuredFindings.find(sf => sf.findingId === findingId);
        if (existingFinding) {
            const updatedFinding: StructuredFinding = { ...existingFinding, value: newValue, status: 'saving' };
            pendingFindingUpsertsRef.current.set(findingId, { finding: updatedFinding, ts: nowTs });
            inspectionDataRef.current.structuredFindings = inspectionDataRef.current.structuredFindings.map(sf =>
                sf.findingId === findingId ? updatedFinding : sf
            );
            setStructuredFindings(prev => prev.map(sf => sf.findingId === findingId ? updatedFinding : sf));
        }
        addActivityLogEntry('تعديل بند فحص (مراجعة)', `تم تعديل قيمة البند إلى "${newValue}"`, undefined, findingId);
        debouncedSave();
    }, [addActivityLogEntry, debouncedSave, isLocked]);

    const handleDeleteFromReview = useCallback((item: ReviewItem) => {
        if (isLocked) return;
        if (item.type === 'note') {
            if (item.categoryId === 'general') {
                handleRemoveGeneralNote(item.id);
            } else {
                handleRemoveCategoryNote(item.categoryId, item.id);
            }
        } else { // type === 'finding'
            if (deletingFindingIds.has(item.id) || !request) return;
            const prevFindings = inspectionDataRef.current.structuredFindings;
            const prevLogs = inspectionDataRef.current.activityLog;

            const nowTs = Date.now();
            lastInteractionRef.current = nowTs;
            pendingFindingDeletesRef.current.set(item.id, { ts: nowTs, saved: false });
            deletedFindingIdsRef.current.set(item.id, nowTs);
            pendingFindingUpsertsRef.current.delete(item.id);
            recentlyAddedFindingIdsRef.current.delete(item.id);
            setDeletingFindingIds(prev => new Set(prev).add(item.id));

            if (debounceTimeoutRef.current) {
                clearTimeout(debounceTimeoutRef.current);
                debounceTimeoutRef.current = null;
            }
            const newStructuredFindings = prevFindings.filter(sf => sf.findingId !== item.id);
            inspectionDataRef.current.structuredFindings = newStructuredFindings;
            const categoryName = item.categoryName;
            const newLog = createActivityLog('حذف بند فحص (مراجعة)', `تم حذف بند "${item.title}" من قسم "${categoryName}"`);
            const newActivityLog = newLog ? [newLog, ...prevLogs] : prevLogs;
            inspectionDataRef.current.activityLog = newActivityLog;

            setStructuredFindings(newStructuredFindings);
            setActivityLog(newActivityLog);

            performSave(false, undefined, {
                structuredFindings: newStructuredFindings,
                deletedFindingIds: [item.id],
                activityLog: newActivityLog
            }).catch((e) => {
                console.error("Delete failed from review", e);
                pendingFindingDeletesRef.current.delete(item.id);
                deletedFindingIdsRef.current.delete(item.id);
                inspectionDataRef.current.structuredFindings = prevFindings;
                inspectionDataRef.current.activityLog = prevLogs;
                if (isMounted.current) {
                    setStructuredFindings(prevFindings);
                    setActivityLog(prevLogs);
                }
                addNotification({ title: 'خطأ', message: 'فشل حذف البند.', type: 'error' });
            }).finally(() => {
                if (isMounted.current) {
                    setDeletingFindingIds(prev => { const newSet = new Set(prev); newSet.delete(item.id); return newSet; });
                }
            });
        }
    }, [handleRemoveGeneralNote, handleRemoveCategoryNote, request, deletingFindingIds, createActivityLog, performSave, isLocked, addNotification]);


    const openImagePreview = useCallback((imageUrl: string) => { setPreviewImageUrl(imageUrl); setIsPreviewModalOpen(true); }, []);

    const handleSave = async (): Promise<boolean> => {
        if (isLocked) return true;
        if (debounceTimeoutRef.current) {
            clearTimeout(debounceTimeoutRef.current);
            debounceTimeoutRef.current = null;
        }
        try {
            const newLog = createActivityLog('حفظ مؤقت', 'تم حفظ جميع التغييرات يدوياً.');
            const newLogArray = newLog ? [newLog, ...inspectionDataRef.current.activityLog] : inspectionDataRef.current.activityLog;
            inspectionDataRef.current.activityLog = newLogArray;
            setActivityLog(newLogArray);
            await performSave(false, undefined, { activityLog: newLogArray });
            addNotification({ title: 'نجاح', message: 'تم حفظ التغييرات بنجاح.', type: 'success' });
            return true;
        } catch (error) {
            console.error("Manual save failed:", error);
            addNotification({ title: 'خطأ في الحفظ', message: 'فشل حفظ التغييرات في السيرفر. يرجى التحقق من الاتصال والمحاولة مرة أخرى.', type: 'error' });
            return false;
        }
    };

    const handleGoBack = async () => {
        const hasPending =
            hasUnsavedChangesRef.current ||
            Boolean(debounceTimeoutRef.current) ||
            pendingNoteUpsertsRef.current.size > 0 ||
            pendingFindingUpsertsRef.current.size > 0 ||
            dirtyReorderSectionRef.current !== null;

        if (hasPending && !isLockedRef.current) {
            if (debounceTimeoutRef.current) {
                clearTimeout(debounceTimeoutRef.current);
                debounceTimeoutRef.current = null;
            }
            try {
                await performSave();
                goBack();
                return;
            } catch (err) {
                showConfirmModal({
                    title: 'تعذر حفظ التغييرات الأخيرة',
                    message: 'فشل حفظ التغييرات الأخيرة على السيرفر. هل أنت متأكد من الخروج؟ (تم حفظ مسودة محلية على جهازك).',
                    onConfirm: () => {
                        goBack();
                    }
                });
                return;
            }
        }
        goBack();
    };

    const executePrintPreparation = async () => {
        if (isPreparingPrintRef.current) return;
        isPreparingPrintRef.current = true;
        setPrintSaveError(null);
        setPrintSaveModalState('saving');

        try {
            // 1. Wait for any in-flight note additions (e.g., compressing/uploading images) to finish
            let safetyPasses = 0;
            while (inFlightAddNotePromisesRef.current.size > 0 && safetyPasses < 5) {
                safetyPasses++;
                await Promise.allSettled(Array.from(inFlightAddNotePromisesRef.current));
            }

            // 2. Cancel pending debounce timer so changes flush immediately
            if (debounceTimeoutRef.current) {
                clearTimeout(debounceTimeoutRef.current);
                debounceTimeoutRef.current = null;
            }

            // 3. Wait for any save currently running in parallel
            if (activeSavePromiseRef.current) {
                try {
                    await activeSavePromiseRef.current;
                } catch {
                    // Handled by fresh save check below
                }
            }

            // 4. Flush all pending notes, findings, deletes, reorders, and failed items before navigating
            if (!isLockedRef.current) {
                const currentData = inspectionDataRef.current;
                const hasSavingOrErrorItems =
                    currentData.generalNotes.some(n => n.status === 'saving' || n.status === 'error') ||
                    Object.values(currentData.categoryNotes).some(arr => (arr || []).some(n => n.status === 'saving' || n.status === 'error')) ||
                    currentData.structuredFindings.some(f => f.status === 'saving' || f.status === 'error');

                const hasPendingDeletes =
                    Array.from(pendingNoteDeletesRef.current.values()).some(d => !d.saved) ||
                    Array.from(pendingFindingDeletesRef.current.values()).some(d => !d.saved);

                const needsSave =
                    hasUnsavedChangesRef.current ||
                    pendingNoteUpsertsRef.current.size > 0 ||
                    pendingFindingUpsertsRef.current.size > 0 ||
                    hasPendingDeletes ||
                    dirtyReorderSectionRef.current !== null ||
                    hasSavingOrErrorItems;

                if (needsSave) {
                    await performSave(false, undefined, {
                        forceFetchBase: activePeersOnRequestRef.current.size > 0
                    });
                }

                if (debounceTimeoutRef.current) {
                    clearTimeout(debounceTimeoutRef.current);
                    debounceTimeoutRef.current = null;
                }

                // Final safety pass in case another save had left items marked 'saving'
                const postSaveData = inspectionDataRef.current;
                const remainingUnsaved =
                    pendingNoteUpsertsRef.current.size > 0 ||
                    pendingFindingUpsertsRef.current.size > 0 ||
                    postSaveData.generalNotes.some(n => n.status === 'saving' || n.status === 'error') ||
                    Object.values(postSaveData.categoryNotes).some(arr => (arr || []).some(n => n.status === 'saving' || n.status === 'error')) ||
                    postSaveData.structuredFindings.some(f => f.status === 'saving' || f.status === 'error');

                if (remainingUnsaved) {
                    await performSave(false, undefined, {
                        forceFetchBase: activePeersOnRequestRef.current.size > 0
                    });
                }
            }

            if (!isMounted.current) return;

            setHasUnsavedChanges(false);
            hasUnsavedChangesRef.current = false;
            setPrintSaveModalState('idle');
            isPreparingPrintRef.current = false;
            setPageRef.current('print-report', { skipUnsavedCheck: true });
        } catch (error) {
            console.error("Print save failed:", error);
            if (!isMounted.current) return;
            isPreparingPrintRef.current = false;
            setPrintSaveError('تعذر حفظ جميع الملاحظات أو الصور في الخادم. يرجى التحقق من اتصال الإنترنت ثم المحاولة مرة أخرى.');
            setPrintSaveModalState('error');
        }
    };

    const handlePreviewAndPrint = async () => {
        if (isPreparingPrintRef.current || printSaveModalState !== 'idle') return;

        // Find if any category lacks technicians
        const categoriesWithNoTechs = visibleFindingCategories.filter(cat => {
            const assigned = request?.technician_assignments?.[cat.id] || [];
            return assigned.length === 0;
        });

        if (categoriesWithNoTechs.length > 0) {
            showConfirmModal({
                title: 'تحديد الفنيين مطلوب',
                message: `لم يتم تحديد فنيين للأقسام التالية: ${categoriesWithNoTechs.map(c => c.name).join('، ')}. هل تود المتابعة للطباعة بأي حال؟`,
                onConfirm: () => {
                    executePrintPreparation();
                }
            });
            return;
        }

        await executePrintPreparation();
    };

    const handleComplete = async () => {
        if (isLockedByStatus) return;
        
        if (settings.enableReviewPrompt) {
            if (settings.whatsappReviewMode === 'silent') {
                await processCompletion(true);
                return;
            } else {
                setIsReviewPromptModalOpen(true);
                return;
            }
        }

        await processCompletion();
    };

    const processCompletion = async (sendReview: boolean = false) => {
        if (!request || isCompleting) return;
        setIsCompleting(true);

        if (debounceTimeoutRef.current) clearTimeout(debounceTimeoutRef.current);
        const newLog = createActivityLog('تغيير حالة الطلب', 'تم تحديد الطلب كمكتمل');
        const newLogArray = newLog ? [newLog, ...activityLog] : activityLog;
        setActivityLog(newLogArray);
        try {
            await performSave(true, RequestStatus.COMPLETE, { activityLog: newLogArray });
            
            // حذف الملاحظات المحلية من المتصفح فقط
            try {
                localStorage.removeItem(getDraftKey(request.id));
            } catch (e) {
                console.warn('Failed to clear local storage draft', e);
            }

            addNotification({ title: 'نجاح', message: 'تم تحديد الطلب كمكتمل.', type: 'success' });
            
            // Set flag to skip scroll restoration when returning to requests page after completion
            window.sessionStorage.setItem('skipScrollRestoration', 'true');

            if (sendReview && whatsappApiStatus === 'connected' && client?.phone && settings.reviewMessage && settings.reviewLink) {
                setIsProcessingWhatsApp(true);
                const message = settings.reviewMessage.replace('{review_link}', settings.reviewLink);
                let phone = client.phone.replace(/\D/g, '');
                if (phone.startsWith('05')) phone = '966' + phone.substring(1);
                else if (phone.length === 9 && phone.startsWith('5')) phone = '966' + phone;
                
                await sendWhatsAppMessage(phone, message, client?.name || 'عميل', {
                    suppressModal: true,
                    successMessage: 'تم ارسال التقيم الى العميل'
                });
                setIsProcessingWhatsApp(false);
            }
            
            sessionStorage.setItem('requests_date_filter', '"today"');
            sessionStorage.setItem('requests_status_filter', '"الكل"');
            sessionStorage.setItem('requests_payment_filter', '"الكل"');
            sessionStorage.setItem('requests_employee_filter', '"الكل"');
            setPage('requests');
        } catch (error) {
            console.error('Completion error:', error);
        } finally {
            setIsCompleting(false);
            setIsProcessingWhatsApp(false);
        }
    };

    const handleReopen = async () => {
        if (!isLocked) return;
        showConfirmModal({
            title: 'إعادة فتح الطلب',
            message: 'هل أنت متأكد من رغبتك في إعادة فتح هذا الطلب؟ سيتمكن الفنيون من التعديل عليه مرة أخرى.',
            onConfirm: async () => {
                const newLog = createActivityLog('تغيير حالة الطلب', 'تم إعادة فتح الطلب');
                const newLogArray = newLog ? [newLog, ...activityLog] : activityLog;
                setActivityLog(newLogArray);
                try {
                    await performSave(true, RequestStatus.IN_PROGRESS, { activityLog: newLogArray });
                    addNotification({ title: 'نجاح', message: 'تم إعادة فتح الطلب بنجاح.', type: 'success' });
                } catch { }
            }
        });
    };

    const handleToggleStamp = async (stamp: ReportStamp) => {
        if (!request || isLocked) return;

        const currentStamps = request.report_stamps || [];
        const isAdding = !currentStamps.includes(stamp);
        const newStamps = isAdding
            ? [...currentStamps, stamp]
            : currentStamps.filter(s => s !== stamp);

        const stampDisplayName = "لم يكتمل بطلب العميل";
        const action = isAdding ? 'إضافة ختم للتقرير' : 'إزالة ختم من التقرير';

        showConfirmModal({
            title: isAdding ? 'إضافة ختم' : 'إزالة ختم',
            message: isAdding
                ? `هل أنت متأكد من إضافة ختم "${stampDisplayName}" إلى التقرير؟ سيظهر هذا الختم بشكل مائي على جميع صفحات التقرير.`
                : 'هل أنت متأكد من إزالة الختم من التقرير؟',
            onConfirm: async () => {
                const details = `"${stampDisplayName}"`;
                const newLog = createActivityLog(action, details);
                const newActivityLog = newLog ? [newLog, ...activityLog] : activityLog;

                try {
                    // Mark interaction to pause sync
                    lastInteractionRef.current = Date.now();

                    const updates: any = {
                        id: request.id,
                        report_stamps: newStamps,
                        activity_log: newActivityLog,
                        updated_at: new Date().toISOString()
                    };

                    setActivityLog(newActivityLog);

                    await updateRequest(updates);

                    addNotification({
                        title: 'تم التحديث',
                        message: isAdding ? 'تمت إضافة الختم للتقرير.' : 'تمت إزالة الختم من التقرير.',
                        type: 'success'
                    });
                } catch (error) {
                    addNotification({ title: 'خطأ', message: 'فشل تحديث خيارات التقرير.', type: 'error' });
                }
            }
        });
    };

    const handleTabSwitch = (tabId: string) => {
        setActiveTab(tabId); // Fixed: setActiveTab
        setActiveFindingGroup(null);
        setIsFindingsSectionOpen(true);
        setCategorySubTab('main');
    };

    const handleNextTab = useCallback(() => {
        const currentIndex = allTabsInOrder.indexOf(activeTab);
        if (currentIndex < allTabsInOrder.length - 1) {
            handleTabSwitch(allTabsInOrder[currentIndex + 1]);
        }
        // Stop at the last tab without wrapping
    }, [activeTab, allTabsInOrder]);

    const handlePrevTab = useCallback(() => {
        const currentIndex = allTabsInOrder.indexOf(activeTab);
        if (currentIndex > 0) {
            handleTabSwitch(allTabsInOrder[currentIndex - 1]);
        }
        // Stop at the first tab without wrapping
    }, [activeTab, allTabsInOrder]);

    // Globals back/forward prevention and section navigation using Alt + Arrow keys
    useEffect(() => {
        const handleGlobalKeyDown = (e: KeyboardEvent) => {
            if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
                // ALWAYS prevent default to block browser back/forward history navigation!
                e.preventDefault();

                // If the currently focused element is NOT an active text input/textarea
                const active = document.activeElement;
                const isWritingInInput = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');

                if (!isWritingInInput) {
                    if (e.key === 'ArrowLeft') {
                        // In RTL, Left is "Next"
                        handleNextTab();
                    } else if (e.key === 'ArrowRight') {
                        // In RTL, Right is "Previous"
                        handlePrevTab();
                    }
                }
            }
        };

        window.addEventListener('keydown', handleGlobalKeyDown, { capture: true });
        return () => window.removeEventListener('keydown', handleGlobalKeyDown, { capture: true });
    }, [handleNextTab, handlePrevTab]);

    const handleModalFindingToggle = (findingId: string) => setSelectedFindingsInModal(prev => { const newSet = new Set(prev); if (newSet.has(findingId)) newSet.delete(findingId); else newSet.add(findingId); return newSet; });

    const handleAddSelectedFindings = () => {
        if (isLocked) return;
        const selectedFindings = predefinedFindings.filter(f => selectedFindingsInModal.has(f.id));

        // Expand bundles
        const expandedFindingsPayload: StructuredFinding[] = [];
        const addedFindingNames: string[] = [];

        selectedFindings.forEach(finding => {
            if (finding.is_bundle && finding.linked_finding_ids) {
                // It's a bundle, find all linked findings
                finding.linked_finding_ids.forEach(linkedId => {
                    const linkedFinding = predefinedFindings.find(pf => pf.id === linkedId);
                    if (linkedFinding) {
                        expandedFindingsPayload.push({
                            findingId: linkedFinding.id,
                            findingName: linkedFinding.name,
                            // Use the configured bundle default value, or empty string
                            value: finding.bundle_default_value || '',
                            categoryId: activeTab, // Fixed: activeTab
                            status: 'saving'
                        });
                        addedFindingNames.push(linkedFinding.name);
                    }
                });
            } else {
                expandedFindingsPayload.push({
                    findingId: finding.id,
                    findingName: finding.name,
                    value: finding.options[0] || '',
                    categoryId: finding.category_id,
                    status: 'saving'
                });
                addedFindingNames.push(finding.name);
            }
        });

        // Deduplication: prevent adding already existing findings in this session
        const currentFindings = inspectionDataRef.current.structuredFindings;
        const existingFindingIds = new Set(currentFindings.map(sf => sf.findingId));
        const filteredPayload = expandedFindingsPayload.filter(f => !existingFindingIds.has(f.findingId));

        // Internal deduplication: case where bundle expansion or selection has internal duplicates
        const finalUniquePayload: StructuredFinding[] = [];
        const seenInPayload = new Set<string>();
        filteredPayload.forEach(f => {
            if (!seenInPayload.has(f.findingId)) {
                seenInPayload.add(f.findingId);
                finalUniquePayload.push(f);
            }
        });

        if (finalUniquePayload.length > 0) {
            const nowTs = Date.now();
            lastInteractionRef.current = nowTs;
            finalUniquePayload.forEach(f => {
                recentlyAddedFindingIdsRef.current.set(f.findingId, nowTs);
                deletedFindingIdsRef.current.delete(f.findingId);
                pendingFindingDeletesRef.current.delete(f.findingId);
                pendingFindingUpsertsRef.current.set(f.findingId, { finding: f, ts: nowTs });
            });
            const nextFindings = [...currentFindings, ...finalUniquePayload];
            inspectionDataRef.current.structuredFindings = nextFindings;
            setStructuredFindings(nextFindings);

            const activeCategory = customFindingCategories.find(c => c.id === activeTab);
            const categoryName = activeCategory?.name || 'قسم غير معروف';
            const addedNames = filteredPayload.map(f => f.findingName);
            const newLog = createActivityLog('إضافة بنود فحص', `تمت إضافة: ${addedNames.map(n => `"${n}"`).join('، ')} إلى قسم "${categoryName}"`);
            const nextLogs = newLog ? [newLog, ...inspectionDataRef.current.activityLog] : inspectionDataRef.current.activityLog;
            if (newLog) {
                inspectionDataRef.current.activityLog = nextLogs;
                setActivityLog(nextLogs);
            }
            setHasUnsavedChanges(true);
            hasUnsavedChangesRef.current = true;
            performSave(false, undefined, { structuredFindings: nextFindings, activityLog: nextLogs }).catch(() => {});
        }
    };

    const handleFindingValueChange = useCallback((findingId: string, newValue: string) => {
        if (isLocked) return;
        const nowTs = Date.now();
        lastInteractionRef.current = nowTs;
        recentlyAddedFindingIdsRef.current.set(findingId, nowTs);
        deletedFindingIdsRef.current.delete(findingId);
        pendingFindingDeletesRef.current.delete(findingId);

        const finding = inspectionDataRef.current.structuredFindings.find(f => f.findingId === findingId);
        if (finding) {
            const updatedFinding: StructuredFinding = { ...finding, value: newValue, status: 'saving' };
            pendingFindingUpsertsRef.current.set(findingId, { finding: updatedFinding, ts: nowTs });
            inspectionDataRef.current.structuredFindings = inspectionDataRef.current.structuredFindings.map(sf =>
                sf.findingId === findingId ? updatedFinding : sf
            );
            setStructuredFindings(prev => prev.map(sf => sf.findingId === findingId ? updatedFinding : sf));

            const categoryName = customFindingCategories.find(c => c.id === finding.categoryId)?.name || 'غير معروف';
            addActivityLogEntry('تعديل بند فحص', `تغيير قيمة البند "${finding.findingName}" إلى "${newValue}" في قسم "${categoryName}"`, undefined, findingId);
        }
        debouncedSave();
    }, [debouncedSave, isLocked, customFindingCategories, addActivityLogEntry]);

    const handleRemoveFinding = useCallback((findingId: string) => {
        if (isLocked) return;
        if (!request) return;

        const currentFindings = inspectionDataRef.current.structuredFindings;
        const prevLogs = inspectionDataRef.current.activityLog;
        const findingToDelete = currentFindings.find(sf => sf.findingId === findingId);
        if (!findingToDelete) return;

        const nowTs = Date.now();
        lastInteractionRef.current = nowTs;
        pendingFindingDeletesRef.current.set(findingId, { ts: nowTs, saved: false });
        deletedFindingIdsRef.current.set(findingId, nowTs);
        pendingFindingUpsertsRef.current.delete(findingId);
        recentlyAddedFindingIdsRef.current.delete(findingId);

        if (debounceTimeoutRef.current) {
            clearTimeout(debounceTimeoutRef.current);
            debounceTimeoutRef.current = null;
        }

        // 1. Optimistic UI update: Remove it immediately from state & ref
        const newStructuredFindings = currentFindings.filter(sf => sf.findingId !== findingId);
        inspectionDataRef.current.structuredFindings = newStructuredFindings;
        setStructuredFindings(newStructuredFindings);

        // 2. Add to activity log 
        const categoryName = customFindingCategories.find(c => c.id === findingToDelete.categoryId)?.name || 'غير معروف';
        const newLog = createActivityLog('حذف بند فحص', `تم حذف بند "${findingToDelete.findingName}" من قسم "${categoryName}"`);
        const nextLogs = newLog ? [newLog, ...prevLogs] : prevLogs;
        if (newLog) {
            inspectionDataRef.current.activityLog = nextLogs;
            setActivityLog(nextLogs);
        }

        // 3. IMMEDIATE SAVE with Override
        performSave(false, undefined, { structuredFindings: newStructuredFindings, deletedFindingIds: [findingId], activityLog: nextLogs }).catch((err) => {
            console.error("Failed to remove finding:", err);
            pendingFindingDeletesRef.current.delete(findingId);
            deletedFindingIdsRef.current.delete(findingId);
            inspectionDataRef.current.structuredFindings = currentFindings;
            inspectionDataRef.current.activityLog = prevLogs;
            if (isMounted.current) {
                setStructuredFindings(currentFindings);
                setActivityLog(prevLogs);
            }
            addNotification({ title: 'خطأ', message: 'فشل حذف البند.', type: 'error' });
        });

    }, [request, customFindingCategories, createActivityLog, isLocked, performSave, addNotification]);

    const handleDeleteAllFindingsForCategory = (categoryId: string) => {
        if (isLocked) return;
        const currentFindings = inspectionDataRef.current.structuredFindings;
        const findingsInCategory = currentFindings.filter(sf => sf.categoryId === categoryId);
        if (findingsInCategory.length === 0) return;

        showConfirmModal({
            title: 'حذف جميع البنود في هذا القسم',
            message: 'هل أنت متأكد من حذف جميع بنود الفحص في هذا القسم؟',
            onConfirm: () => {
                if (!request) return;

                const nowTs = Date.now();
                lastInteractionRef.current = nowTs;
                if (debounceTimeoutRef.current) {
                    clearTimeout(debounceTimeoutRef.current);
                    debounceTimeoutRef.current = null;
                }

                const latestFindings = inspectionDataRef.current.structuredFindings;
                const prevLogs = inspectionDataRef.current.activityLog;
                const categoryName = customFindingCategories.find(c => c.id === categoryId)?.name || 'غير معروف';
                const newStructuredFindings = latestFindings.filter(sf => sf.categoryId !== categoryId);
                const deletedIds = latestFindings.filter(sf => sf.categoryId === categoryId).map(f => f.findingId);

                deletedIds.forEach(id => {
                    pendingFindingDeletesRef.current.set(id, { ts: nowTs, saved: false });
                    deletedFindingIdsRef.current.set(id, nowTs);
                    pendingFindingUpsertsRef.current.delete(id);
                    recentlyAddedFindingIdsRef.current.delete(id);
                });

                // Optimistic UI updates
                inspectionDataRef.current.structuredFindings = newStructuredFindings;
                setStructuredFindings(newStructuredFindings);
                const newLog = createActivityLog('حذف جماعي', `تم حذف جميع البنود من قسم "${categoryName}"`);
                const nextLogs = newLog ? [newLog, ...prevLogs] : prevLogs;
                if (newLog) {
                    inspectionDataRef.current.activityLog = nextLogs;
                    setActivityLog(nextLogs);
                }

                // Immediate Save
                performSave(false, undefined, { structuredFindings: newStructuredFindings, deletedFindingIds: deletedIds, activityLog: nextLogs })
                    .then(() => {
                        addNotification({ title: 'نجاح', message: 'تم حذف البنود.', type: 'success' });
                    })
                    .catch((err) => {
                        console.error("Failed to bulk delete findings:", err);
                        deletedIds.forEach(id => {
                            pendingFindingDeletesRef.current.delete(id);
                            deletedFindingIdsRef.current.delete(id);
                        });
                        inspectionDataRef.current.structuredFindings = latestFindings;
                        inspectionDataRef.current.activityLog = prevLogs;
                        if (isMounted.current) {
                            setStructuredFindings(latestFindings);
                            setActivityLog(prevLogs);
                        }
                        addNotification({ title: 'خطأ', message: 'فشل حذف البنود.', type: 'error' });
                    });
            }
        });
    };

    // --- Global Retry Logic ---
    const errorCount = useMemo(() => {
        let count = 0;
        if (generalNotes.some(n => n.status === 'error')) count++;
        structuredFindings.forEach(f => { if (f.status === 'error') count++; });
        Object.values(categoryNotes).forEach((notes: Note[]) => { if (notes.some(n => n.status === 'error')) count++; });
        Object.values(voiceMemos).forEach((memos: VoiceMemo[]) => { if (memos.some(n => n.status === 'error')) count++; });
        return count;
    }, [generalNotes, structuredFindings, categoryNotes, voiceMemos]);

    const handleRetryAll = async () => {
        if (isLocked) return;

        const nowTs = Date.now();
        const updateStatus = <T extends { status?: 'saving' | 'saved' | 'error' }>(items: T[]): T[] => items.map(item => item.status === 'error' ? { ...item, status: 'saving' } : item);

        const nextGen = updateStatus(inspectionDataRef.current.generalNotes);
        nextGen.forEach(n => {
            if (n.status === 'saving') pendingNoteUpsertsRef.current.set(n.id, { sectionId: 'general', note: n, ts: nowTs });
        });
        inspectionDataRef.current.generalNotes = nextGen;

        const nextFindings = updateStatus(inspectionDataRef.current.structuredFindings);
        nextFindings.forEach(f => {
            if (f.status === 'saving') pendingFindingUpsertsRef.current.set(f.findingId, { finding: f, ts: nowTs });
        });
        inspectionDataRef.current.structuredFindings = nextFindings;

        const nextCats: Record<string, Note[]> = {};
        for (const key in inspectionDataRef.current.categoryNotes) {
            nextCats[key] = updateStatus(inspectionDataRef.current.categoryNotes[key] || []);
            nextCats[key].forEach(n => {
                if (n.status === 'saving') pendingNoteUpsertsRef.current.set(n.id, { sectionId: key, note: n, ts: nowTs });
            });
        }
        inspectionDataRef.current.categoryNotes = nextCats;

        setGeneralNotes(nextGen);
        setStructuredFindings(nextFindings);
        setCategoryNotes(nextCats);
        setVoiceMemos(prev => {
            const newMap = { ...prev };
            for (const key in newMap) { newMap[key] = updateStatus(newMap[key]); }
            inspectionDataRef.current.voiceMemos = newMap;
            return newMap;
        });

        await performSave();
    };

    const handleRetryItem = useCallback(async (id: string, type: 'note' | 'finding' | 'voice', categoryId?: string | 'general') => {
        if (isLocked) return;

        const nowTs = Date.now();
        if (type === 'note') {
            if (categoryId === 'general') {
                const nextGen = inspectionDataRef.current.generalNotes.map(n => n.id === id ? { ...n, status: 'saving' as const } : n);
                const retried = nextGen.find(n => n.id === id);
                if (retried) pendingNoteUpsertsRef.current.set(id, { sectionId: 'general', note: retried, ts: nowTs });
                inspectionDataRef.current.generalNotes = nextGen;
                setGeneralNotes(prev => prev.map(n => n.id === id ? { ...n, status: 'saving' } : n));
            } else if (categoryId) {
                const nextList = (inspectionDataRef.current.categoryNotes[categoryId] || []).map(n => n.id === id ? { ...n, status: 'saving' as const } : n);
                const retried = nextList.find(n => n.id === id);
                if (retried) pendingNoteUpsertsRef.current.set(id, { sectionId: categoryId, note: retried, ts: nowTs });
                inspectionDataRef.current.categoryNotes = { ...inspectionDataRef.current.categoryNotes, [categoryId]: nextList };
                setCategoryNotes(prev => ({ ...prev, [categoryId]: (prev[categoryId] || []).map(n => n.id === id ? { ...n, status: 'saving' } : n) }));
            }
        } else if (type === 'finding') {
            const nextFindings = inspectionDataRef.current.structuredFindings.map(sf => sf.findingId === id ? { ...sf, status: 'saving' as const } : sf);
            const retried = nextFindings.find(f => f.findingId === id);
            if (retried) pendingFindingUpsertsRef.current.set(id, { finding: retried, ts: nowTs });
            inspectionDataRef.current.structuredFindings = nextFindings;
            setStructuredFindings(prev => prev.map(sf => sf.findingId === id ? { ...sf, status: 'saving' } : sf));
        } else if (type === 'voice') {
            setVoiceMemos(prev => {
                if (!categoryId || categoryId === 'general') return prev;
                const next = { ...prev, [categoryId]: (prev[categoryId] || []).map(m => m.id === id ? { ...m, status: 'saving' as const } : m) };
                inspectionDataRef.current.voiceMemos = next;
                return next;
            });
        }

        performSave();
    }, [isLocked, performSave]);

    // --- Activity Log Enhancements ---
    const logParticipants = useMemo(() => {
        const participants = new Map<string, string>();
        activityLog.forEach(log => {
            if (!participants.has(log.employeeId)) {
                participants.set(log.employeeId, log.employeeName);
            }
        });
        return Array.from(participants, ([id, name]) => ({ id, name }));
    }, [activityLog]);

    // --- Dynamic Category Extraction from Logs ---
    const logCategories = useMemo(() => {
        const categories = new Set<string>();
        // Look for patterns like 'في قسم "..."' in details
        const catRegex = /في قسم "([^"]+)"/;
        activityLog.forEach(log => {
            const match = log.details.match(catRegex);
            if (match) {
                categories.add(match[1]);
            } else if (log.action.includes('عامة')) {
                categories.add('ملاحظات عامة');
            }
        });
        return Array.from(categories);
    }, [activityLog]);

    const filteredActivityLog = useMemo(() => {
        let filtered = activityLog;

        // Filter by employee
        if (activityLogFilter !== 'all') {
            filtered = filtered.filter(log => log.employeeId === activityLogFilter);
        }

        // Filter by category
        if (activityLogCategoryFilter !== 'all') {
            filtered = filtered.filter(log => {
                const catRegex = /في قسم "([^"]+)"/;
                const match = log.details.match(catRegex);
                if (activityLogCategoryFilter === 'ملاحظات عامة') {
                    return log.action.includes('عامة') || (match && match[1] === 'ملاحظات عامة');
                }
                return match && match[1] === activityLogCategoryFilter;
            });
        }

        // Filter by search term
        if (activityLogSearch.trim()) {
            const term = activityLogSearch.toLowerCase();
            filtered = filtered.filter(log =>
                log.action.toLowerCase().includes(term) ||
                log.details.toLowerCase().includes(term) ||
                log.employeeName.toLowerCase().includes(term)
            );
        }

        return filtered;
    }, [activityLog, activityLogFilter, activityLogCategoryFilter, activityLogSearch]);

    // --- Helper to Navigate to Item from Log ---
    const handleLogClick = useCallback((log: ActivityLog) => {
        if (!log.link_id && !log.details.includes('قسم')) return;

        // 1. Identify Target Tab
        let targetTab = '';
        if (log.action.includes('ملاحظة عامة') || log.details.includes('ملاحظات عامة')) {
            targetTab = 'general-notes';
        } else {
            const catRegex = /في قسم "([^"]+)"/;
            const match = log.details.match(catRegex);
            if (match) {
                const categoryName = match[1];
                const category = customFindingCategories.find(c => c.name === categoryName);
                if (category) targetTab = category.id;
            }
        }

        if (targetTab) {
            setActiveTab(targetTab);
            setIsActivityDrawerOpen(false);

            // 2. Scroll and Highlight (if we have a link_id)
            if (log.link_id) {
                setTimeout(() => {
                    const element = document.getElementById(`notecard-${log.link_id}`) ||
                        document.getElementById(`finding-${log.link_id}`);
                    if (element) {
                        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        element.classList.add('animate-pulse-blue');
                        setTimeout(() => element.classList.remove('animate-pulse-blue'), 3000);
                    }
                }, 300);
            }
        }
    }, [customFindingCategories, setActiveTab]);

    const handleClearActivityLog = useCallback(() => {
        if (!can('delete_activity_log')) {
            addNotification({ title: 'تنبيه', message: 'ليس لديك صلاحية لمسح سجل النشاط.', type: 'warning' });
            return;
        }

        showConfirmModal({
            title: 'مسح سجل النشاط',
            message: 'هل أنت متأكد من رغبتك في مسح سجل النشاط بالكامل لهذا الطلب؟ سيؤدي ذلك إلى حذف سجل الحركات الطويل وتسريع تصفح وأداء الطلب بشكل ملحوظ لسهولة معالجته. لا يمكن التراجع عن هذا الإجراء.',
            onConfirm: async () => {
                if (!request) return;

                lastInteractionRef.current = Date.now(); // Mark interaction
                isClearingLogsRef.current = true; // Set clearing flag

                // Create a single log entry specifying that the log was cleared
                const newLog = createActivityLog('مسح سجل النشاط', `تم مسح سجل النشاط القديم بالكامل بواسطة ${authUser?.name || 'المستخدم'} للحد من استهلاك الذاكرة وتسريع أداء التطبيق.`);
                const newActivityLog = newLog ? [newLog] : [];

                const updatedRequest: Partial<InspectionRequest> & { id: string } = {
                    id: request.id,
                    activity_log: newActivityLog,
                    updated_at: new Date().toISOString()
                };

                try {
                    await updateRequest(updatedRequest);
                    setActivityLog(newActivityLog);
                    addNotification({ title: 'نجاح', message: 'تم مسح سجل النشاط القديم بنجاح وتحسين سرعة أداء الطلب.', type: 'success' });
                } catch (err) {
                    console.error("Failed to clear activity log:", err);
                    isClearingLogsRef.current = false; // Reset if failed
                    addNotification({ title: 'خطأ', message: 'فشل مسح سجل النشاط.', type: 'error' });
                }
            }
        });
    }, [request, authUser, createActivityLog, updateRequest, setActivityLog, showConfirmModal, addNotification, can]);

    if (!request) {
        if (isFetchingRequest || (selectedRequestId && fetchAttemptedRef.current !== selectedRequestId)) {
            return (
                <div className="flex justify-center items-center h-full p-12">
                    <RefreshCwIcon className="w-8 h-8 animate-spin text-blue-500" />
                </div>
            );
        }
        return <div className="p-6 dark:text-gray-300">الرجاء اختيار طلب أولاً. <button onClick={() => setPage('requests')} className="text-blue-600 dark:text-blue-400">العودة للطلبات</button></div>;
    }

    const toggleMultiSelect = (sectionId: string) => {
        const isActive = multiSelectMode[sectionId];
        // Only one section can be in multi-select mode at a time
        setMultiSelectMode(prev => ({ [sectionId]: !prev[sectionId] }));

        // Clear selections when exiting mode
        if (isActive) {
            setSelectedNoteIds(prev => {
                const newSelected = { ...prev };
                delete newSelected[sectionId];
                return newSelected;
            });
        }
    };

    const handleNoteSelection = (sectionId: string, noteId: string) => {
        setSelectedNoteIds(prev => {
            const sectionSet = new Set(prev[sectionId] || []);
            if (sectionSet.has(noteId)) {
                sectionSet.delete(noteId);
            } else {
                sectionSet.add(noteId);
            }
            return { ...prev, [sectionId]: sectionSet };
        });
    };

    const applyColorToSelectedNotes = (color: HighlightColor | null) => {
        if (isLocked) return;
        const activeSection = Object.keys(multiSelectMode).find(key => multiSelectMode[key]);
        if (!activeSection) return;

        const idsToColor = selectedNoteIds[activeSection];
        if (!idsToColor || idsToColor.size === 0) {
            addNotification({ title: 'تنبيه', message: 'لم تحدد أي ملاحظات.', type: 'info' });
            return;
        }

        const nowTs = Date.now();
        lastInteractionRef.current = nowTs;

        const updateLogic = (notes: Note[]) => notes.map(note => {
            if (idsToColor.has(note.id)) {
                const updated: Note = { ...note, highlightColor: color === null ? undefined : color, status: 'saving' as const };
                pendingNoteUpsertsRef.current.set(note.id, { sectionId: activeSection, note: updated, ts: nowTs });
                recentlyAddedNoteIdsRef.current.set(note.id, nowTs);
                pendingNoteDeletesRef.current.delete(note.id);
                deletedNoteIdsRef.current.delete(note.id);
                return updated;
            }
            return note;
        });

        if (activeSection === 'general') {
            const nextGen = updateLogic(inspectionDataRef.current.generalNotes);
            inspectionDataRef.current.generalNotes = nextGen;
            setGeneralNotes(nextGen);
        } else {
            const nextList = updateLogic(inspectionDataRef.current.categoryNotes[activeSection] || []);
            inspectionDataRef.current.categoryNotes = {
                ...inspectionDataRef.current.categoryNotes,
                [activeSection]: nextList
            };
            setCategoryNotes(prev => ({
                ...prev,
                [activeSection]: nextList
            }));
        }

        // Clear selection after applying
        setSelectedNoteIds(prev => ({ ...prev, [activeSection]: new Set() }));

        debouncedSave();
    };

    const handleToggleSelectAll = (sectionId: string, notes: Note[]) => {
        const validNotes = notes.filter(n => n.text !== '__HANDWRITTEN_REPORT_TRUE__');
        setSelectedNoteIds(prev => {
            const currentSelected = prev[sectionId] || new Set();
            if (currentSelected.size === validNotes.length && validNotes.length > 0) {
                return { ...prev, [sectionId]: new Set() };
            } else {
                return { ...prev, [sectionId]: new Set(validNotes.map(n => n.id)) };
            }
        });
    };

    const handleStartReorder = (sectionId: string | 'general', currentNotes: Note[]) => {
        if (isLocked) return;
        const validNotes = currentNotes.filter(n => n.text !== '__HANDWRITTEN_REPORT_TRUE__');
        setReorderBackup(prev => ({
            ...prev,
            [sectionId]: [...validNotes]
        }));
        setReorderMode(prev => ({ ...prev, [sectionId]: true }));
        // Close move mode if open
        setMoveMode(prev => ({ ...prev, [sectionId]: false }));
        setMultiSelectMode(prev => ({ ...prev, [sectionId]: false }));
    };

    const handleCancelReorder = (sectionId: string | 'general') => {
        const backup = reorderBackup[sectionId];
        if (backup) {
            if (sectionId === 'general') {
                const systemNotes = inspectionDataRef.current.generalNotes.filter(n => n.text === '__HANDWRITTEN_REPORT_TRUE__');
                const restored = [...backup, ...systemNotes];
                inspectionDataRef.current.generalNotes = restored;
                setGeneralNotes(restored);
            } else {
                inspectionDataRef.current.categoryNotes = {
                    ...inspectionDataRef.current.categoryNotes,
                    [sectionId]: backup
                };
                setCategoryNotes(prev => ({ ...prev, [sectionId]: backup }));
            }
        }
        setReorderMode(prev => ({ ...prev, [sectionId]: false }));
        setDraggedNoteInfo(null);
        setDragOverTarget(null);
        setLastMovedNoteId(null);
        setLastMoveDirection(null);
    };

    const handleSaveReorder = async (sectionId: string | 'general') => {
        if (isLocked) return;
        setReorderMode(prev => ({ ...prev, [sectionId]: false }));
        setDraggedNoteInfo(null);
        setDragOverTarget(null);
        setLastMovedNoteId(null);
        setLastMoveDirection(null);

        dirtyReorderSectionRef.current = sectionId;
        const catName = sectionId === 'general' ? 'الملاحظات العامة' : (requestCategories.find(c => c.id === sectionId)?.name || 'غير معروف');
        const details = `تم حفظ ترتيب الملاحظات في قسم "${catName}"`;
        const newLog = createActivityLog('حفظ ترتيب الملاحظات', details);
        const nextLogs = newLog ? [newLog, ...inspectionDataRef.current.activityLog] : inspectionDataRef.current.activityLog;
        if (newLog) {
            inspectionDataRef.current.activityLog = nextLogs;
            setActivityLog(nextLogs);
        }

        if (request) {
            if (debounceTimeoutRef.current) {
                clearTimeout(debounceTimeoutRef.current);
                debounceTimeoutRef.current = null;
            }
            try {
                await performSave(false, undefined, { reorderSection: sectionId, activityLog: nextLogs });
                addNotification({ title: 'تم حفظ الترتيب', message: `تم حفظ ترتيب الملاحظات في قسم ${catName} بنجاح`, type: 'success' });
            } catch (err) {
                console.error("Failed to save reordered notes:", err);
                addNotification({ title: 'خطأ', message: 'فشل حفظ ترتيب الملاحظات.', type: 'error' });
            }
        }
    };

    const toggleMoveMode = (sectionId: string | 'general') => {
        if (isLocked) return;
        setMoveMode(prev => {
            const next = !prev[sectionId];
            if (!next) {
                setSelectedNoteIds(s => ({ ...s, [sectionId]: new Set() }));
            }
            return { ...prev, [sectionId]: next };
        });
        // Close reorder mode if open
        setReorderMode(prev => ({ ...prev, [sectionId]: false }));
        setMultiSelectMode(prev => ({ ...prev, [sectionId]: false }));
    };

    const handleReorderNote = (categoryId: string | 'general', fromIndex: number, toIndex: number) => {
        if (isLocked) return;
        const notesList = categoryId === 'general'
            ? inspectionDataRef.current.generalNotes
            : (inspectionDataRef.current.categoryNotes[categoryId] || []);
        const filteredList = notesList.filter(n => n.text !== '__HANDWRITTEN_REPORT_TRUE__');
        if (fromIndex < 0 || fromIndex >= filteredList.length || toIndex < 0 || toIndex >= filteredList.length || fromIndex === toIndex) {
            return;
        }

        const reordered = [...filteredList];
        const [movedItem] = reordered.splice(fromIndex, 1);
        reordered.splice(toIndex, 0, movedItem);

        if (categoryId === 'general') {
            const systemNotes = notesList.filter(n => n.text === '__HANDWRITTEN_REPORT_TRUE__');
            const nextGen = [...reordered, ...systemNotes];
            inspectionDataRef.current.generalNotes = nextGen;
            setGeneralNotes(nextGen);
        } else {
            inspectionDataRef.current.categoryNotes = {
                ...inspectionDataRef.current.categoryNotes,
                [categoryId]: reordered
            };
            setCategoryNotes(prev => ({ ...prev, [categoryId]: reordered }));
        }

        // Set last moved note and direction for clear visual highlighting
        setLastMovedNoteId(movedItem.id);
        setLastMoveDirection(toIndex < fromIndex ? 'up' : 'down');

        // Smoothly scroll the moved note into view if it moves out of view
        setTimeout(() => {
            const noteEl = document.getElementById(`note-${movedItem.id}`);
            if (noteEl) {
                noteEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        }, 50);

        // Only auto-save if not in reorder mode (e.g. if invoked outside)
        if (!reorderMode[categoryId]) {
            dirtyReorderSectionRef.current = categoryId;
            const catName = categoryId === 'general' ? 'الملاحظات العامة' : customFindingCategories.find(c => c.id === categoryId)?.name || 'غير معروف';
            addActivityLogEntry('إعادة ترتيب ملاحظة', `تم تغيير ترتيب الملاحظة "${movedItem.text.substring(0, 30)}..." في قسم "${catName}"`, undefined, movedItem.id);
            debouncedSave();
        }
    };

    const handleDragStart = (e: React.DragEvent, id: string, categoryId: string | 'general', index: number) => {
        if (isLocked || !reorderMode[categoryId]) return;
        e.dataTransfer.setData('text/plain', id);
        e.dataTransfer.effectAllowed = 'move';
        setDraggedNoteInfo({ id, categoryId, index });
    };

    const handleDragOver = (e: React.DragEvent, categoryId: string | 'general', index: number) => {
        if (isLocked || !reorderMode[categoryId] || !draggedNoteInfo) return;
        if (draggedNoteInfo.categoryId !== categoryId) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (draggedNoteInfo.index !== index) {
            handleReorderNote(categoryId, draggedNoteInfo.index, index);
            setDraggedNoteInfo({ id: draggedNoteInfo.id, categoryId, index });
        }
        if (!dragOverTarget || dragOverTarget.index !== index) {
            setDragOverTarget({ categoryId, index });
        }
    };

    const handleDragLeave = () => {
        // Handled naturally on drop or end
    };

    const handleDrop = (e: React.DragEvent, categoryId: string | 'general', dropIndex: number) => {
        e.preventDefault();
        if (isLocked || !reorderMode[categoryId] || !draggedNoteInfo) return;
        if (draggedNoteInfo.categoryId === categoryId && draggedNoteInfo.index !== dropIndex) {
            handleReorderNote(categoryId, draggedNoteInfo.index, dropIndex);
        }
        setDraggedNoteInfo(null);
        setDragOverTarget(null);
    };

    const handleDragEnd = () => {
        setDraggedNoteInfo(null);
        setDragOverTarget(null);
    };

    const handleMoveSingleNote = async (noteId: string, fromCategoryId: string | 'general', toCategoryId: string | 'general') => {
        if (isLocked || fromCategoryId === toCategoryId) return;

        let noteToMove: Note | undefined;
        let newFromGeneral = [...inspectionDataRef.current.generalNotes];
        let newFromCategories = { ...inspectionDataRef.current.categoryNotes };

        if (fromCategoryId === 'general') {
            noteToMove = newFromGeneral.find(n => n.id === noteId);
            newFromGeneral = newFromGeneral.filter(n => n.id !== noteId);
        } else {
            noteToMove = (newFromCategories[fromCategoryId] || []).find(n => n.id === noteId);
            newFromCategories[fromCategoryId] = (newFromCategories[fromCategoryId] || []).filter(n => n.id !== noteId);
        }

        if (!noteToMove) return;

        const nowTs = Date.now();
        lastInteractionRef.current = nowTs;
        const updatedMovedNote: Note = {
            ...noteToMove,
            categoryId: toCategoryId,
            status: 'saving'
        };

        pendingNoteUpsertsRef.current.set(updatedMovedNote.id, { sectionId: toCategoryId, note: updatedMovedNote, ts: nowTs });
        recentlyAddedNoteIdsRef.current.set(updatedMovedNote.id, nowTs);
        pendingNoteDeletesRef.current.delete(updatedMovedNote.id);
        deletedNoteIdsRef.current.delete(updatedMovedNote.id);

        if (toCategoryId === 'general') {
            newFromGeneral.push(updatedMovedNote);
        } else {
            newFromCategories[toCategoryId] = [...(newFromCategories[toCategoryId] || []), updatedMovedNote];
        }

        const fromName = fromCategoryId === 'general' ? 'الملاحظات العامة' : customFindingCategories.find(c => c.id === fromCategoryId)?.name || 'غير معروف';
        const toName = toCategoryId === 'general' ? 'الملاحظات العامة' : customFindingCategories.find(c => c.id === toCategoryId)?.name || 'غير معروف';
        const details = `تم نقل ملاحظة "${noteToMove.text.substring(0, 30)}..." من قسم "${fromName}" إلى قسم "${toName}"`;

        const newLog = createActivityLog('نقل ملاحظة', details, noteToMove.image, noteToMove.id);
        const newActivityLog = newLog ? [newLog, ...inspectionDataRef.current.activityLog] : inspectionDataRef.current.activityLog;

        inspectionDataRef.current.generalNotes = newFromGeneral;
        inspectionDataRef.current.categoryNotes = newFromCategories;
        if (newLog) inspectionDataRef.current.activityLog = newActivityLog;

        setGeneralNotes(newFromGeneral);
        setCategoryNotes(newFromCategories);
        if (newLog) setActivityLog(newActivityLog);

        if (request) {
            if (debounceTimeoutRef.current) {
                clearTimeout(debounceTimeoutRef.current);
                debounceTimeoutRef.current = null;
            }
            try {
                await performSave(false, undefined, { activityLog: newActivityLog });
                addNotification({ title: 'تم النقل بنجاح', message: `تم نقل الملاحظة إلى ${toName}`, type: 'success' });
            } catch (err) {
                console.error("Failed to move note:", err);
                addNotification({ title: 'خطأ', message: 'فشل حفظ نقل الملاحظة.', type: 'error' });
            }
        }
    };

    const handleBulkMoveNotes = async (fromCategoryId: string | 'general', toCategoryId: string | 'general') => {
        if (isLocked || fromCategoryId === toCategoryId || !toCategoryId) return;

        const selectedSet = selectedNoteIds[fromCategoryId];
        if (!selectedSet || selectedSet.size === 0) {
            addNotification({ title: 'تنبيه', message: 'يرجى تحديد ملاحظة واحدة على الأقل لنقلها.', type: 'info' });
            return;
        }

        const nowTs = Date.now();
        lastInteractionRef.current = nowTs;
        let newFromGeneral = [...inspectionDataRef.current.generalNotes];
        let newFromCategories = { ...inspectionDataRef.current.categoryNotes };
        const notesToMove: Note[] = [];

        if (fromCategoryId === 'general') {
            newFromGeneral = newFromGeneral.filter(n => {
                if (selectedSet.has(n.id)) {
                    const moved: Note = { ...n, categoryId: toCategoryId, status: 'saving' };
                    notesToMove.push(moved);
                    return false;
                }
                return true;
            });
        } else {
            newFromCategories[fromCategoryId] = (newFromCategories[fromCategoryId] || []).filter(n => {
                if (selectedSet.has(n.id)) {
                    const moved: Note = { ...n, categoryId: toCategoryId, status: 'saving' };
                    notesToMove.push(moved);
                    return false;
                }
                return true;
            });
        }

        if (notesToMove.length === 0) return;

        notesToMove.forEach(moved => {
            pendingNoteUpsertsRef.current.set(moved.id, { sectionId: toCategoryId, note: moved, ts: nowTs });
            recentlyAddedNoteIdsRef.current.set(moved.id, nowTs);
            pendingNoteDeletesRef.current.delete(moved.id);
            deletedNoteIdsRef.current.delete(moved.id);
        });

        if (toCategoryId === 'general') {
            newFromGeneral = [...newFromGeneral, ...notesToMove];
        } else {
            newFromCategories[toCategoryId] = [...(newFromCategories[toCategoryId] || []), ...notesToMove];
        }

        const fromName = fromCategoryId === 'general' ? 'الملاحظات العامة' : (requestCategories.find(c => c.id === fromCategoryId)?.name || 'غير معروف');
        const toName = toCategoryId === 'general' ? 'الملاحظات العامة' : (requestCategories.find(c => c.id === toCategoryId)?.name || 'غير معروف');
        const details = `تم نقل ${notesToMove.length} ملاحظة من قسم "${fromName}" إلى قسم "${toName}"`;

        const newLog = createActivityLog('نقل ملاحظات جماعي', details);
        const newActivityLog = newLog ? [newLog, ...inspectionDataRef.current.activityLog] : inspectionDataRef.current.activityLog;

        inspectionDataRef.current.generalNotes = newFromGeneral;
        inspectionDataRef.current.categoryNotes = newFromCategories;
        if (newLog) inspectionDataRef.current.activityLog = newActivityLog;

        setGeneralNotes(newFromGeneral);
        setCategoryNotes(newFromCategories);
        if (newLog) setActivityLog(newActivityLog);

        // Clear multi-select state and move mode
        setSelectedNoteIds(prev => ({ ...prev, [fromCategoryId]: new Set() }));
        setMultiSelectMode(prev => ({ ...prev, [fromCategoryId]: false }));
        setMoveMode(prev => ({ ...prev, [fromCategoryId]: false }));
        setSelectedMoveTargetCategory(prev => ({ ...prev, [fromCategoryId]: '' }));
        setIsBulkMoveDropdownOpen(false);

        if (request) {
            if (debounceTimeoutRef.current) {
                clearTimeout(debounceTimeoutRef.current);
                debounceTimeoutRef.current = null;
            }
            try {
                await performSave(false, undefined, { activityLog: newActivityLog });
                addNotification({ title: 'تم النقل بنجاح', message: `تم نقل ${notesToMove.length} ملاحظة إلى قسم ${toName}`, type: 'success' });
            } catch (err) {
                console.error("Failed to move notes in bulk:", err);
                addNotification({ title: 'خطأ', message: 'فشل حفظ النقل الجماعي للملاحظات.', type: 'error' });
            }
        }
    };

    const renderNotes = (notesArray: Note[], categoryId: string | 'general') => {
        const filteredArray = notesArray.filter(note => note.text !== '__HANDWRITTEN_REPORT_TRUE__');
        const isReordering = !!reorderMode[categoryId];
        const isMoving = !!moveMode[categoryId];
        const isInMultiSelectMode = !!multiSelectMode[categoryId] || isMoving;
        const selectedSet = selectedNoteIds[categoryId] || new Set();

        return filteredArray.map((note, index) => {
            const isDeleting = deletingNoteIds.has(note.id);
            const colorStyle = note.highlightColor ? highlightColors[note.highlightColor] : null;
            const isSelected = selectedSet.has(note.id);
            const isDragTarget = isReordering && dragOverTarget?.categoryId === categoryId && dragOverTarget?.index === index;
            const isBeingDragged = isReordering && draggedNoteInfo?.id === note.id;
            const isJustMoved = isReordering && lastMovedNoteId === note.id;

            return (
                <div key={note.id} className="flex items-center gap-2 w-full">
                    {/* Multi-Select / Move Checkbox */}
                    {isInMultiSelectMode && (
                        <div
                            className="flex items-center justify-center p-1.5 flex-shrink-0 cursor-pointer"
                            onClick={(e) => {
                                e.stopPropagation();
                                handleNoteSelection(categoryId, note.id);
                            }}
                        >
                            <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => handleNoteSelection(categoryId, note.id)}
                                className="w-5 h-5 text-blue-600 rounded border-slate-300 dark:border-slate-600 focus:ring-blue-500 cursor-pointer accent-blue-600"
                            />
                        </div>
                    )}

                    {/* Android-style Drag Grip & Up/Down Arrows (Visible ONLY in Reorder Mode) */}
                    {isReordering && (
                        <div className="flex items-center gap-1 flex-shrink-0">
                            <div
                                draggable
                                onDragStart={(e) => handleDragStart(e, note.id, categoryId, index)}
                                onDragEnd={handleDragEnd}
                                className="cursor-grab active:cursor-grabbing p-1.5 text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/40 border border-blue-200 dark:border-blue-700 rounded-lg hover:bg-blue-100 transition-colors flex items-center justify-center shadow-sm"
                                title="اسحب لإعادة الترتيب"
                            >
                                <Equal className="w-4 h-4" />
                            </div>

                            <div className="w-6 h-6 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center text-[11px] font-bold border border-slate-200 dark:border-slate-600">
                                {index + 1}
                            </div>

                            <div className="flex flex-col">
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleReorderNote(categoryId, index, index - 1);
                                    }}
                                    disabled={index === 0}
                                    className={`p-0.5 rounded transition-colors ${
                                        index === 0
                                            ? 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                                            : 'text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-slate-700'
                                    }`}
                                    title="تحريك لأعلى"
                                >
                                    <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleReorderNote(categoryId, index, index + 1);
                                    }}
                                    disabled={index === filteredArray.length - 1}
                                    className={`p-0.5 rounded transition-colors ${
                                        index === filteredArray.length - 1
                                            ? 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
                                            : 'text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-slate-700'
                                    }`}
                                    title="تحريك لأسفل"
                                >
                                    <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                            </div>
                        </div>
                    )}

                    <li
                        id={`note-${note.id}`}
                        draggable={isReordering}
                        onDragStart={(e) => handleDragStart(e, note.id, categoryId, index)}
                        onDragOver={(e) => handleDragOver(e, categoryId, index)}
                        onDragLeave={handleDragLeave}
                        onDrop={(e) => handleDrop(e, categoryId, index)}
                        onDragEnd={handleDragEnd}
                        className={`relative flex flex-col sm:flex-row sm:items-start p-3 border rounded-xl gap-3 animate-slide-in-down transition-all duration-200 w-full h-auto ${
                            colorStyle ? colorStyle.cardBg : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                        } ${isDeleting ? 'opacity-50 pointer-events-none' : ''} ${
                            isBeingDragged ? 'ring-2 ring-blue-500 border-blue-500 bg-blue-50/90 dark:bg-blue-900/60 shadow-xl opacity-90 scale-[1.01]' : 'hover:shadow-md'
                        } ${
                            isDragTarget ? 'ring-2 ring-blue-400 border-blue-400 bg-blue-100/80 dark:bg-blue-900/40 scale-[1.01] shadow-lg' : ''
                        } ${
                            isJustMoved ? 'ring-2 ring-amber-500 border-amber-500 bg-amber-50 dark:bg-amber-950/80 shadow-xl scale-[1.01]' : ''
                        } ${
                            isSelected ? 'ring-2 ring-blue-500 border-blue-500 bg-blue-50/40 dark:bg-blue-900/30' : ''
                        }`}
                        onClick={() => {
                            if (isInMultiSelectMode) {
                                handleNoteSelection(categoryId, note.id);
                            }
                        }}
                    >
                        <div
                            className="flex items-start gap-3 flex-grow min-w-0 cursor-pointer color-picker-trigger"
                            onClick={(e) => {
                                if (isInMultiSelectMode) {
                                    e.stopPropagation();
                                    handleNoteSelection(categoryId, note.id);
                                    return;
                                }
                                if (!isLocked && !isReordering) setColorPickerOpenFor(note.id);
                            }}
                        >
                            {note.image && (
                                <img
                                    src={note.image}
                                    alt="صورة ملاحظة"
                                    className="w-12 h-12 sm:w-16 sm:h-16 object-cover rounded-md cursor-pointer border p-0.5 flex-shrink-0"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        openImagePreview(note.image!);
                                    }}
                                />
                            )}
                            <div className="flex-grow pt-0.5 overflow-hidden w-full">
                                <p className="break-words text-base sm:text-lg dark:text-slate-200 whitespace-pre-wrap leading-relaxed w-full min-w-0">
                                    {note.text}
                                </p>
                                <div className="flex items-center gap-2 flex-wrap mt-1">
                                    {note.authorName && (
                                        <span className="text-[10px] text-gray-500">
                                            أضافها: {note.authorName}
                                        </span>
                                    )}
                                    {categoryId !== 'general' && !!settings.reportSettings.categoryFieldNotesEnabled?.[categoryId] && (note.isFieldNote || note.stage === 'field') && (
                                        <span className="inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-700">
                                            <span>{settings.reportSettings.categoryFieldNotesTitles?.[categoryId] || 'ميداني (تجربة الطريق)'}</span>
                                        </span>
                                    )}
                                    {isJustMoved && (
                                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500 text-white shadow-sm animate-pulse">
                                            {lastMoveDirection === 'up' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />}
                                            <span>تم نقلها هنا</span>
                                        </span>
                                    )}
                                </div>
                            </div>
                            <StatusIndicator status={note.status} onRetry={() => handleRetryItem(note.id, 'note', categoryId)} />
                        </div>

                        {/* Normal Action Buttons (hidden during reordering or multi-select) */}
                        {can('manage_notes') && !isLocked && !isInMultiSelectMode && !isReordering && (
                            <div className="flex sm:flex-col items-center justify-end gap-1.5 mt-2 sm:mt-0 sm:border-r pt-2 sm:pt-0 sm:pr-2 dark:border-slate-700 flex-shrink-0">
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        openEditNoteModal(note, categoryId);
                                    }}
                                    disabled={isDeleting}
                                    className="text-yellow-500 hover:text-yellow-700 p-1 rounded hover:bg-yellow-50 dark:hover:bg-slate-700"
                                    title="تعديل الملاحظة"
                                >
                                    <Icon name="edit" className="w-4 h-4" />
                                </button>
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        if (categoryId === 'general') handleRemoveGeneralNote(note.id);
                                        else handleRemoveCategoryNote(categoryId, note.id);
                                    }}
                                    disabled={isDeleting}
                                    className="text-red-500 hover:text-red-700 p-1 rounded hover:bg-red-50 dark:hover:bg-slate-700"
                                    title="حذف الملاحظة"
                                >
                                    {isDeleting ? <Icon name="refresh-cw" className="w-4 h-4 animate-spin" /> : <Icon name="delete" className="w-4 h-4" />}
                                </button>
                            </div>
                        )}

                        {colorPickerOpenFor === note.id && !isReordering && (
                            <div
                                ref={colorPickerRef}
                                className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-[100] bg-white dark:bg-slate-800 shadow-2xl rounded-2xl border-2 border-slate-200 dark:border-slate-600 p-2.5 flex flex-col sm:flex-row items-center gap-2.5 animate-scale-in max-w-[95vw]"
                                onClick={(e) => e.stopPropagation()}
                            >
                                <div className="flex items-center gap-1.5">
                                    {(Object.keys(highlightColors) as HighlightColor[]).map((color) => (
                                        <button
                                            key={color}
                                            type="button"
                                            onClick={() => handleHighlightColorChange(note.id, categoryId, color)}
                                            className={`w-6 h-6 rounded-full transition-all ${highlightColors[color].bg} ${
                                                note.highlightColor === color ? `ring-2 ring-offset-2 dark:ring-offset-slate-800 ${highlightColors[color].ring}` : 'hover:scale-125'
                                            }`}
                                            title={highlightColors[color].name}
                                        />
                                    ))}
                                    <div className="w-px h-6 bg-slate-200 dark:bg-slate-600 mx-1"></div>
                                    <button
                                        type="button"
                                        onClick={() => handleHighlightColorChange(note.id, categoryId, null)}
                                        className="w-6 h-6 rounded-full border-2 border-slate-200 dark:border-slate-500 bg-white dark:bg-slate-600 flex items-center justify-center hover:scale-125 transition-transform"
                                        title="إزالة اللون"
                                    >
                                        <XIcon className="w-4 h-4 text-slate-500 dark:text-slate-300" />
                                    </button>
                                </div>

                                {categoryId !== 'general' && !!settings.reportSettings.categoryFieldNotesEnabled?.[categoryId] && (
                                    <>
                                        <div className="hidden sm:block w-px h-6 bg-slate-200 dark:bg-slate-600"></div>
                                        <div className="block sm:hidden w-full h-px bg-slate-200 dark:bg-slate-600"></div>
                                        <div className="flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-900/80 rounded-xl border border-slate-200 dark:border-slate-700">
                                            <button
                                                type="button"
                                                onClick={() => handleSetNoteStage(categoryId, note.id, 'workshop')}
                                                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                                                    !note.isFieldNote && note.stage !== 'field'
                                                        ? 'bg-blue-600 text-white shadow-xs'
                                                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                                                }`}
                                                title="نقل إلى فحص فني"
                                            >
                                                فحص فني
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleSetNoteStage(categoryId, note.id, 'field')}
                                                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                                                    note.isFieldNote || note.stage === 'field'
                                                        ? 'bg-emerald-600 text-white shadow-xs'
                                                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                                                }`}
                                                title={`نقل إلى ${settings.reportSettings.categoryFieldNotesTitles?.[categoryId] || 'ميداني'}`}
                                            >
                                                {settings.reportSettings.categoryFieldNotesTitles?.[categoryId] || 'ميداني'}
                                            </button>
                                        </div>
                                    </>
                                )}
                            </div>
                        )}
                    </li>
                </div>
            );
        });
    };


    const renderFindingsForCategory = (categoryId: string) => {
        if (!categoryId) return null;
        const activeCategory = customFindingCategories.find(c => c.id === categoryId);
        if (!activeCategory) return null;

        const isFieldNotesConfigured = !!settings.reportSettings.categoryFieldNotesEnabled?.[categoryId];
        const fieldNotesSectionTitle = settings.reportSettings.categoryFieldNotesTitles?.[categoryId] || 'الملاحظات الميدانية (تجربة الطريق)';

        const currentCategoryNotes = categoryNotes[categoryId] || [];
        const workshopNotes = isFieldNotesConfigured
            ? currentCategoryNotes.filter(n => !n.isFieldNote && n.stage !== 'field')
            : currentCategoryNotes;
        const fieldNotes = isFieldNotesConfigured
            ? currentCategoryNotes.filter(n => n.isFieldNote || n.stage === 'field')
            : [];
        const rawFindings = structuredFindings.filter(sf => sf.categoryId === categoryId);

        // Deduplication Logic: Ensure only one card per findingId is rendered.
        // We use a Map to keep the most up-to-date version (prioritizing 'saved' over 'saving').
        const uniqueFindingsMap = new Map<string, StructuredFinding>();
        rawFindings.forEach(finding => {
            const existing = uniqueFindingsMap.get(finding.findingId);
            // If doesn't exist, or existing is 'saving' and current is 'saved', replace it.
            if (!existing || (existing.status !== 'saved' && finding.status === 'saved')) {
                uniqueFindingsMap.set(finding.findingId, finding);
            }
        });

        const addedFindings = Array.from(uniqueFindingsMap.values());

        // Define availableFindings for the BatchFindingEntry modal
        const availableFindings = predefinedFindings.filter(f => f.category_id === categoryId);

        const findingsToRender = addedFindings.map(finding => {
            const predefined = predefinedFindings.find(pf => pf.id === finding.findingId);
            return { finding, predefined };
        });

        const assignedTechIds = request?.technician_assignments?.[categoryId] || [];
        const allStaff = [...technicians, ...employees.filter(e => e.preferences?.isTechnician)];
        const assignedTechs = allStaff.filter(t => assignedTechIds.includes(t.id));
        const assignedNames = assignedTechs.map(t => t.name).join('، ');
        const isInMultiSelectMode = multiSelectMode[categoryId];

        return (
            <div key={activeTab} className="animate-fade-in flex flex-col w-full">

                <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-4 mb-4">
                    {/* SubTabs removed or simplified if needed, keeping simple here for flat list */}
                    <div className="flex gap-2">
                        {/* We could add subtabs here if voice memos are needed per category */}
                    </div>

                    <div className="flex items-center flex-wrap gap-2.5 self-end sm:self-center">
                        {/* Move Notes Toggle Button */}
                        {!isLocked && can('manage_notes') && (
                            <button
                                type="button"
                                onClick={() => toggleMoveMode(categoryId)}
                                className={`flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full transition-all border shadow-xs ${
                                    moveMode[categoryId]
                                        ? 'bg-blue-600 text-white border-blue-600 ring-2 ring-blue-300 dark:ring-blue-900 shadow-sm'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:text-blue-600'
                                }`}
                                title="تفعيل تحديد ونقل الملاحظات"
                            >
                                <FolderInput className="w-3.5 h-3.5" />
                                <span>{moveMode[categoryId] ? 'إلغاء وضع النقل' : 'نقل ملاحظات'}</span>
                            </button>
                        )}

                        {/* Reorder Notes Toggle Button */}
                        {!isLocked && can('manage_notes') && currentCategoryNotes.length > 1 && (
                            <button
                                type="button"
                                onClick={() => {
                                    if (reorderMode[categoryId]) {
                                        handleSaveReorder(categoryId);
                                    } else {
                                        handleStartReorder(categoryId, currentCategoryNotes);
                                    }
                                }}
                                className={`flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-full transition-all border shadow-xs ${
                                    reorderMode[categoryId]
                                        ? 'bg-amber-600 text-white border-amber-600 ring-2 ring-amber-300 dark:ring-amber-900 shadow-sm'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-amber-50 dark:hover:bg-amber-900/30 hover:text-amber-600'
                                }`}
                                title="تفعيل ترتيب الملاحظات"
                            >
                                <ArrowUpDown className="w-3.5 h-3.5" />
                                <span>{reorderMode[categoryId] ? 'حفظ الترتيب' : 'ترتيب الملاحظات'}</span>
                            </button>
                        )}

                        {/* Handwritten Mode Toggle Switch */}
                        {!isLockedByStatus && (
                            <div className="flex items-center gap-2 bg-slate-100 dark:bg-slate-800/80 border border-slate-200/60 dark:border-slate-700 px-3 py-1.5 rounded-full shadow-sm text-xs select-none">
                                <span className="font-bold text-slate-600 dark:text-slate-300">تقرير يدوي:</span>
                                <label className="relative inline-flex items-center cursor-pointer">
                                    <input 
                                        type="checkbox" 
                                        checked={isHandwrittenChecked} 
                                        onChange={(e) => handleToggleHandwritten(e.target.checked)} 
                                        className="sr-only peer" 
                                        disabled={isLockedByStatus}
                                    />
                                    <div className="w-10 h-5 bg-slate-300 dark:bg-slate-600 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-slate-600 peer-checked:bg-amber-500"></div>
                                </label>
                            </div>
                        )}

                        {/* Technician Button */}
                        <button
                            onClick={() => {
                                if (!isLocked) {
                                    setTechnicianModalTarget({ id: categoryId, name: activeCategory.name });
                                    setIsTechnicianModalOpen(true);
                                }
                            }}
                            disabled={isLocked}
                            className={`flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300 ${!isLocked ? `hover:text-${themeColor}-600 dark:hover:text-${themeColor}-400 bg-slate-100 dark:bg-slate-700/50 cursor-pointer hover:border-${themeColor}-200 dark:hover:border-${themeColor}-800` : 'bg-transparent text-slate-500 cursor-default'} px-3 py-1.5 rounded-full transition-colors border border-transparent whitespace-nowrap overflow-hidden max-w-full sm:max-w-md`}
                            title={assignedNames}
                        >
                            <UserCircleIcon className={`w-4 h-4 shrink-0 ${assignedTechs.length > 0 ? 'text-blue-500' : ''}`} />
                            <span className="truncate">
                                {assignedTechs.length > 0
                                    ? <span className="font-medium"><span className="text-xs text-slate-400 font-normal ml-1">بواسطة:</span><span className="text-blue-600 dark:text-blue-400">{assignedNames}</span></span>
                                    : 'تحديد الفنيين'}
                            </span>
                        </button>
                    </div>
                </div>

                <div className="flex flex-col gap-4">
                    {availableFindings.length > 0 && (
                        <div className="flex flex-col h-auto bg-[#f8fafc] dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 mb-4">
                            <div className="p-2 flex justify-between items-center cursor-pointer bg-slate-100 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-700 transition-colors hover:bg-slate-200 dark:hover:bg-slate-800" onClick={() => setIsFindingsSectionOpen(!isFindingsSectionOpen)}>
                                <div className="flex items-center gap-2">
                                    <ChevronDownIcon className={`w-5 h-5 text-slate-400 transition-transform duration-300 ${isFindingsSectionOpen ? 'rotate-180' : ''}`} />
                                    <h4 className="font-bold text-slate-700 dark:text-slate-300 text-sm">بنود الفحص ({addedFindings.length})</h4>
                                    {addedFindings.length > 0 && can('manage_findings') && !isLocked && (
                                        <button onClick={(e) => { e.stopPropagation(); handleDeleteAllFindingsForCategory(categoryId); }} className="text-red-500 hover:text-red-700 p-1 rounded-full hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors" title="حذف جميع البنود">
                                            <Icon name="delete" className="w-4 h-4" />
                                        </button>
                                    )}
                                </div>
                                <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                                    <div className="flex bg-white dark:bg-slate-800 rounded-lg p-0.5 border border-slate-200 dark:border-slate-600 shadow-sm">
                                        <button onClick={() => { setFindingsViewMode('grid'); setIsColumnsView(false); }} className={`p-1.5 rounded-md transition-all ${findingsViewMode === 'grid' && !isColumnsView && !isGroupedView ? `bg-${themeColor}-50 text-${themeColor}-600 dark:bg-${themeColor}-900/30 dark:text-${themeColor}-400` : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'}`} title="عرض شبكة"><Icon name="findings" className="w-4 h-4" /></button>
                                        <button onClick={() => { setFindingsViewMode('list'); setIsColumnsView(false); }} className={`p-1.5 rounded-md transition-all ${findingsViewMode === 'list' && !isColumnsView && !isGroupedView ? `bg-${themeColor}-50 text-${themeColor}-600 dark:bg-${themeColor}-900/30 dark:text-${themeColor}-400` : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'}`} title="عرض قائمة"><ClipboardListIcon className="w-4 h-4" /></button>
                                        <button onClick={() => { setIsGroupedView(!isGroupedView); if (!isGroupedView) setIsColumnsView(false); }} className={`p-1.5 rounded-md transition-all ${isGroupedView && !isColumnsView ? 'bg-purple-50 text-purple-600 dark:bg-purple-900/30 dark:text-purple-400' : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'}`} title="عرض المجموعات"><Icon name="appearance" className="w-4 h-4" /></button>
                                        <button onClick={() => { setIsColumnsView(!isColumnsView); if (!isColumnsView) setIsGroupedView(false); }} className={`p-1.5 rounded-md transition-all ${isColumnsView ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400 ring-1 ring-blue-400 shadow-sm' : 'text-slate-400 hover:text-slate-600 dark:hover:text-slate-300'}`} title="عرض الأعمدة (يمين - وسط - يسار)">
                                            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                <rect x="3" y="3" width="5" height="18" rx="1"/>
                                                <rect x="10" y="3" width="5" height="18" rx="1"/>
                                                <rect x="17" y="3" width="5" height="18" rx="1"/>
                                            </svg>
                                        </button>
                                    </div>
                                    {!isLocked && <Button onClick={() => setIsFindingModalOpen(true)} size="sm" leftIcon={<Icon name="add" className="w-4 h-4" />} disabled={!can('manage_findings')} className="text-xs px-3 py-1.5 h-8">إضافة بنود</Button>}
                                </div>
                            </div>
                            <div className={`transition-[max-height] duration-500 ease-in-out ${isFindingsSectionOpen ? 'max-h-[5000px]' : 'max-h-0 overflow-hidden'}`}>
                                <div className="p-2 bg-[#f8fafc] dark:bg-slate-800/50">
                                    {findingsToRender.length > 0 ? (
                                        <div className="flex flex-col gap-4">
                                            {isColumnsView ? (
                                                (() => {
                                                    const rightItems: typeof findingsToRender = [];
                                                    const centerItems: typeof findingsToRender = [];
                                                    const leftItems: typeof findingsToRender = [];
                                                    const otherItems: typeof findingsToRender = [];

                                                    findingsToRender.forEach(item => {
                                                        const pos = item.predefined?.report_position;
                                                        const grp = item.predefined?.group || '';
                                                        const grps = item.predefined?.groups || [];
                                                        const allGrp = [grp, ...grps].join(' ');

                                                        if (pos === 'right' || /يمين|right/i.test(allGrp)) {
                                                            rightItems.push(item);
                                                        } else if (pos === 'left' || /يسار|left/i.test(allGrp)) {
                                                            leftItems.push(item);
                                                        } else if (pos === 'center' || /وسط|center/i.test(allGrp)) {
                                                            centerItems.push(item);
                                                        } else {
                                                            otherItems.push(item);
                                                        }
                                                    });

                                                    const hasPositionData = rightItems.length > 0 || leftItems.length > 0 || centerItems.length > 0;

                                                    let columns: { id: string; title: string; color: string; items: typeof findingsToRender }[] = [];

                                                    if (hasPositionData) {
                                                        columns = [
                                                            { id: 'right', title: 'الجهة اليمنى', color: 'emerald', items: rightItems },
                                                            { id: 'center', title: 'الوسط', color: 'blue', items: [...centerItems, ...otherItems] },
                                                            { id: 'left', title: 'الجهة اليسرى', color: 'purple', items: leftItems }
                                                        ];
                                                    } else {
                                                        const groupsMap: Record<string, typeof findingsToRender> = {};
                                                        findingsToRender.forEach(item => {
                                                            const g = item.predefined?.group || item.predefined?.groups?.[0] || 'البنود العامة';
                                                            groupsMap[g] = groupsMap[g] || [];
                                                            groupsMap[g].push(item);
                                                        });
                                                        const colorList = ['blue', 'emerald', 'purple', 'amber', 'rose', 'indigo'];
                                                        columns = Object.entries(groupsMap).map(([title, items], idx) => ({
                                                            id: `col-${idx}`,
                                                            title,
                                                            color: colorList[idx % colorList.length],
                                                            items
                                                        }));
                                                    }

                                                    return (
                                                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 items-start">
                                                            {columns.map(col => (
                                                                <div 
                                                                    key={col.id} 
                                                                    className="flex flex-col bg-white dark:bg-slate-900/60 p-3 rounded-2xl border border-slate-200/90 dark:border-slate-700/80 shadow-sm"
                                                                >
                                                                    <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-slate-100 dark:border-slate-800">
                                                                        <h5 className="text-xs font-black text-slate-800 dark:text-slate-200 flex items-center gap-2">
                                                                            <span className={`w-2 h-3.5 rounded-full bg-${col.color}-500 inline-block`}></span>
                                                                            {col.title}
                                                                        </h5>
                                                                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                                                            {col.items.length}
                                                                        </span>
                                                                    </div>
                                                                    {col.items.length > 0 ? (
                                                                        <div className="flex flex-col gap-2">
                                                                            {col.items.map(({ finding, predefined }) => (
                                                                                <FindingCard 
                                                                                    key={finding.findingId} 
                                                                                    finding={finding} 
                                                                                    predefined={predefined} 
                                                                                    onUpdate={handleFindingValueChange} 
                                                                                    onRemove={handleRemoveFinding} 
                                                                                    onRetry={(id) => handleRetryItem(id, 'finding')} 
                                                                                    onPreview={openImagePreview} 
                                                                                    isDeleting={deletingFindingIds.has(finding.findingId)} 
                                                                                    canManage={can('manage_findings')} 
                                                                                    isLocked={isLocked} 
                                                                                    viewMode="list" 
                                                                                />
                                                                            ))}
                                                                        </div>
                                                                    ) : (
                                                                        <div className="py-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 dark:border-slate-700/60 rounded-xl">
                                                                            لا توجد بنود
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            ))}
                                                        </div>
                                                    );
                                                })()
                                            ) : isGroupedView ? (
                                                (() => {
                                                    const groupsMap: Record<string, typeof findingsToRender> = {};
                                                    findingsToRender.forEach(item => {
                                                        const g = item.predefined?.group || item.predefined?.groups?.[0] || 'غير مصنف';
                                                        groupsMap[g] = groupsMap[g] || [];
                                                        groupsMap[g].push(item);
                                                    });
                                                    return Object.entries(groupsMap).map(([groupName, groupItems]) => (
                                                        <div key={groupName} className="flex flex-col gap-3">
                                                            <h5 className="text-[10px] uppercase tracking-wider font-black text-slate-400 dark:text-slate-500 border-b dark:border-slate-700 pb-1 flex items-center gap-2">
                                                                <div className="w-1 h-3 bg-blue-500 rounded-full"></div>{groupName}
                                                            </h5>
                                                            <div className={findingsViewMode === 'grid' ? "grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-2" : "flex flex-col gap-2"}>
                                                                {groupItems.map(({ finding, predefined }) => (
                                                                    <FindingCard key={finding.findingId} finding={finding} predefined={predefined} onUpdate={handleFindingValueChange} onRemove={handleRemoveFinding} onRetry={(id) => handleRetryItem(id, 'finding')} onPreview={openImagePreview} isDeleting={deletingFindingIds.has(finding.findingId)} canManage={can('manage_findings')} isLocked={isLocked} viewMode={findingsViewMode} />
                                                                ))}
                                                            </div>
                                                        </div>
                                                    ));
                                                })()
                                            ) : (
                                                <div className={findingsViewMode === 'grid' ? "grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-8 gap-2" : "flex flex-col gap-2"}>
                                                    {findingsToRender.map(({ finding, predefined }) => (
                                                        <FindingCard key={finding.findingId} finding={finding} predefined={predefined} onUpdate={handleFindingValueChange} onRemove={handleRemoveFinding} onRetry={(id) => handleRetryItem(id, 'finding')} onPreview={openImagePreview} isDeleting={deletingFindingIds.has(finding.findingId)} canManage={can('manage_findings')} isLocked={isLocked} viewMode={findingsViewMode} />
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    ) : (
                                        <div className="text-center py-6 flex flex-col items-center justify-center">
                                            <div className="w-12 h-12 bg-slate-100 dark:bg-slate-700 rounded-full flex items-center justify-center mb-2 text-slate-400"><Icon name="findings" className="w-6 h-6" /></div>
                                            <h5 className="text-slate-600 dark:text-slate-400 font-bold mb-1 text-sm">لا توجد بنود مضافة</h5>
                                            {!isLocked && <button onClick={() => setIsFindingModalOpen(true)} className={`group flex flex-col items-center justify-center w-full max-w-sm h-24 border-2 border-dashed border-slate-300 dark:border-slate-600 rounded-2xl hover:border-${themeColor}-500 hover:bg-${themeColor}-50 dark:hover:bg-slate-700/50 transition-all duration-300 mt-2`}><div className="w-8 h-8 bg-white dark:bg-slate-800 rounded-full shadow-md flex items-center justify-center mb-2 group-hover:scale-110 transition-transform"><Icon name="add" className={`w-4 h-4 text-${themeColor}-600`} /></div><span className={`text-xs font-bold text-slate-600 dark:text-slate-400 group-hover:text-${themeColor}-600`}>إضافة بنود فحص</span></button>}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}


                    {/* Notes Section */}
                    <div className="flex flex-col gap-4">
                        {/* Section 1: Technical Notes */}
                        <div className="flex flex-col h-auto">
                            <div className="p-3 bg-slate-100 dark:bg-slate-800 border dark:border-slate-700 rounded-t-xl shadow-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                                <div className="flex items-center gap-3">
                                    <h4 className="text-base sm:text-lg font-bold text-slate-800 dark:text-slate-200">
                                        {isFieldNotesConfigured && fieldNotes.length > 0 ? `الملاحظات الفنية (${workshopNotes.length})` : `الملاحظات (${workshopNotes.length})`}
                                    </h4>
                                    {workshopNotes.length > 0 && can('manage_notes') && !isLocked && (
                                        <button
                                            type="button"
                                            onClick={() => isFieldNotesConfigured ? handleDeleteNotesByStage(categoryId, 'workshop') : handleDeleteAllCategoryNotes(categoryId)}
                                            className="text-red-500 hover:text-red-700 p-1 rounded hover:bg-red-50 dark:hover:bg-slate-700"
                                            title="حذف جميع الملاحظات"
                                        >
                                            <Icon name="delete" className="w-4 h-4" />
                                        </button>
                                    )}
                                </div>
                                <div className="flex items-center gap-2 self-end sm:self-center">
                                    {can('manage_notes') && !isLocked && currentCategoryNotes.length > 0 && (
                                        <div className="flex items-center gap-2">
                                            {isInMultiSelectMode && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleToggleSelectAll(categoryId, currentCategoryNotes)}
                                                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline font-bold px-2 py-1 bg-blue-50 dark:bg-blue-900/30 rounded-lg transition-colors"
                                                >
                                                    {selectedNoteIds[categoryId]?.size === currentCategoryNotes.length ? 'إلغاء تحديد الكل' : 'تحديد الكل'}
                                                </button>
                                            )}
                                            <Button size="sm" variant={isInMultiSelectMode ? 'primary' : 'secondary'} onClick={() => toggleMultiSelect(categoryId)}>
                                                {isInMultiSelectMode ? 'إلغاء التحديد' : 'تحديد متعدد'}
                                            </Button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="bg-[#f8fafc] dark:bg-slate-900/50 p-2 sm:p-4 border-x border-b rounded-b-xl border-slate-200 dark:border-slate-700/50 h-auto custom-scrollbar overflow-x-hidden">
                                {/* Reorder Mode Banner */}
                                {reorderMode[categoryId] && (
                                    <div className="fixed top-14 sm:top-16 left-1/2 -translate-x-1/2 z-[100] w-[92%] sm:w-auto max-w-2xl bg-amber-50/95 dark:bg-slate-900/95 backdrop-blur-xl border-2 border-amber-500 rounded-2xl p-3.5 shadow-2xl flex flex-col sm:flex-row items-center justify-between gap-3 animate-slide-in-down">
                                        <div className="flex items-center gap-2">
                                            <span className="w-3 h-3 rounded-full bg-amber-500 animate-pulse"></span>
                                            <div>
                                                <span className="text-xs sm:text-sm font-bold text-amber-900 dark:text-amber-100">
                                                    وضع ترتيب الملاحظات نشط
                                                </span>
                                                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                                    اسحب الملاحظة من المقبض = أو استخدم الأسهم ↑ ↓ لتعديل الترتيب
                                                </p>
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() => handleSaveReorder(categoryId)}
                                                className="flex items-center gap-1.5 text-xs font-bold px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl shadow-md transition-all active:scale-95 cursor-pointer"
                                            >
                                                <Check className="w-4 h-4" />
                                                <span>حفظ الترتيب</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleCancelReorder(categoryId)}
                                                className="flex items-center gap-1 text-xs font-semibold px-3 py-2 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 rounded-xl transition-colors cursor-pointer"
                                            >
                                                <X className="w-3.5 h-3.5" />
                                                <span>إلغاء</span>
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {/* Move Mode Toolbar */}
                                {moveMode[categoryId] && (
                                    <div className="fixed top-14 sm:top-16 left-1/2 -translate-x-1/2 z-[100] w-[92%] sm:w-auto max-w-3xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-2 border-blue-500 rounded-2xl p-3.5 shadow-2xl flex flex-col sm:flex-row items-center justify-between gap-3 animate-slide-in-down">
                                        <div className="flex items-center gap-3">
                                            <div className="flex items-center gap-2 bg-blue-50 dark:bg-blue-900/40 px-3 py-1.5 rounded-xl border border-blue-200 dark:border-blue-800">
                                                <input
                                                    type="checkbox"
                                                    id={`select-all-move-${categoryId}`}
                                                    checked={(selectedNoteIds[categoryId]?.size || 0) === currentCategoryNotes.length && currentCategoryNotes.length > 0}
                                                    onChange={() => handleToggleSelectAll(categoryId, currentCategoryNotes)}
                                                    className="w-4 h-4 text-blue-600 rounded border-slate-300 dark:border-slate-600 focus:ring-blue-500 cursor-pointer accent-blue-600"
                                                />
                                                <label htmlFor={`select-all-move-${categoryId}`} className="text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                                                    تحديد الكل
                                                </label>
                                            </div>
                                            <span className="text-xs px-3 py-1.5 rounded-xl bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300 font-bold border border-blue-200 dark:border-blue-800">
                                                تم تحديد {selectedNoteIds[categoryId]?.size || 0} ملاحظة
                                            </span>
                                        </div>

                                        <div className="flex items-center flex-wrap gap-2">
                                            <div className="flex items-center gap-1.5">
                                                <span className="text-xs font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap">نقل إلى:</span>
                                                <select
                                                    value={selectedMoveTargetCategory[categoryId] || ''}
                                                    onChange={(e) => setSelectedMoveTargetCategory(prev => ({ ...prev, [categoryId]: e.target.value }))}
                                                    className="text-xs font-semibold bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-xl px-3 py-1.5 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 outline-none"
                                                >
                                                    <option value="">-- اختر القسم المستهدف --</option>
                                                    {getTargetCategoriesForSection(categoryId).map(target => (
                                                        <option key={target.id} value={target.id}>
                                                            {target.name}
                                                        </option>
                                                    ))}
                                                </select>
                                            </div>

                                            <button
                                                type="button"
                                                disabled={!selectedNoteIds[categoryId]?.size || !selectedMoveTargetCategory[categoryId]}
                                                onClick={() => handleBulkMoveNotes(categoryId, selectedMoveTargetCategory[categoryId])}
                                                className={`flex items-center gap-1.5 text-xs font-bold px-4 py-2 rounded-xl transition-all shadow-md ${
                                                    selectedNoteIds[categoryId]?.size && selectedMoveTargetCategory[categoryId]
                                                        ? 'bg-blue-600 hover:bg-blue-700 text-white active:scale-95 cursor-pointer'
                                                        : 'bg-slate-200 dark:bg-slate-700 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                                                }`}
                                            >
                                                <FolderInput className="w-3.5 h-3.5" />
                                                <span>تنفيذ النقل</span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => toggleMoveMode(categoryId)}
                                                className="text-xs font-semibold px-3 py-2 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl border border-slate-300 dark:border-slate-600 transition-colors cursor-pointer"
                                            >
                                                إلغاء
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {workshopNotes.length > 0 ? (
                                    <ul className="space-y-3">
                                        {renderNotes(workshopNotes, categoryId)}
                                    </ul>
                                ) : (
                                    <div className="text-center py-6 text-slate-400 flex flex-col items-center justify-center">
                                        <p className="text-xs sm:text-sm">لا توجد ملاحظات.</p>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Section 2: Field Notes / Road Test */}
                        {isFieldNotesConfigured && (
                            <div className="flex flex-col h-auto">
                                {fieldNotes.length > 0 ? (
                                    <>
                                        <div className="p-3 bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-t-xl shadow-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                                            <div className="flex items-center gap-3">
                                                <h4 className="text-base sm:text-lg font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                                                    <span>{fieldNotesSectionTitle}</span>
                                                    <span className="px-2 py-0.5 rounded-full text-xs font-extrabold bg-emerald-600 text-white">
                                                        {fieldNotes.length}
                                                    </span>
                                                </h4>
                                                {can('manage_notes') && !isLocked && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteNotesByStage(categoryId, 'field')}
                                                        className="text-red-500 hover:text-red-700 p-1 rounded hover:bg-red-50 dark:hover:bg-slate-700"
                                                        title={`حذف جميع ملاحظات ${fieldNotesSectionTitle}`}
                                                    >
                                                        <Icon name="delete" className="w-4 h-4" />
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        <div className="bg-[#f0fdf4]/50 dark:bg-emerald-950/20 p-2 sm:p-4 border-x border-b rounded-b-xl border-emerald-200/80 dark:border-emerald-800/40 h-auto custom-scrollbar overflow-x-hidden pb-8">
                                            <ul className="space-y-3">
                                                {renderNotes(fieldNotes, categoryId)}
                                            </ul>
                                        </div>
                                    </>
                                ) : (
                                    <div className={`p-3.5 rounded-xl border transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 ${
                                        fieldTestedCategories[categoryId] === 'tested_clear' || fieldTestedCategories[categoryId] === true
                                            ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 shadow-xs'
                                            : fieldTestedCategories[categoryId] === 'not_tested'
                                            ? 'bg-red-50/90 dark:bg-red-950/40 border-red-300 dark:border-red-800 shadow-xs'
                                            : 'bg-slate-50 dark:bg-slate-800/60 border-dashed border-slate-300 dark:border-slate-700'
                                    }`}>
                                        <div className="flex items-center gap-3">
                                            <div className={`w-8 h-8 rounded-lg flex items-center justify-center font-bold text-base ${
                                                fieldTestedCategories[categoryId] === 'tested_clear' || fieldTestedCategories[categoryId] === true
                                                    ? 'bg-emerald-600 text-white shadow-xs'
                                                    : fieldTestedCategories[categoryId] === 'not_tested'
                                                    ? 'bg-red-600 text-white shadow-xs'
                                                    : 'bg-slate-200 dark:bg-slate-700 text-slate-500'
                                            }`}>
                                                {fieldTestedCategories[categoryId] === 'tested_clear' || fieldTestedCategories[categoryId] === true
                                                    ? '✓'
                                                    : fieldTestedCategories[categoryId] === 'not_tested'
                                                    ? '✕'
                                                    : '—'}
                                            </div>
                                            <div>
                                                <h5 className={`text-sm font-bold ${
                                                    fieldTestedCategories[categoryId] === 'tested_clear' || fieldTestedCategories[categoryId] === true
                                                        ? 'text-emerald-950 dark:text-emerald-200'
                                                        : fieldTestedCategories[categoryId] === 'not_tested'
                                                        ? 'text-red-950 dark:text-red-200'
                                                        : 'text-slate-700 dark:text-slate-300'
                                                }`}>
                                                    {fieldNotesSectionTitle}
                                                </h5>
                                                <p className="text-xs text-slate-500 dark:text-slate-400">
                                                    {fieldTestedCategories[categoryId] === 'tested_clear' || fieldTestedCategories[categoryId] === true
                                                        ? 'تم الاعتماد: ستظهر في التقرير كـ (تمت التجربة الميدانية — سليمة ولا توجد ملاحظات)'
                                                        : fieldTestedCategories[categoryId] === 'not_tested'
                                                        ? 'تم الاعتماد: ستظهر في التقرير كـ (ملاحظة حمراء: بدون تجربة ميدانية)'
                                                        : 'غير محدد (لن يظهر هذا القسم في التقرير حتى يتم تحديد خيار أو كتابة ملاحظات)'}
                                                </p>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-2 flex-wrap self-end sm:self-center">
                                            <button
                                                type="button"
                                                disabled={isLocked}
                                                onClick={() => {
                                                    const isCurrentlyClear = fieldTestedCategories[categoryId] === 'tested_clear' || fieldTestedCategories[categoryId] === true;
                                                    handleSetFieldTestStatus(categoryId, isCurrentlyClear ? null : 'tested_clear');
                                                }}
                                                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                                                    fieldTestedCategories[categoryId] === 'tested_clear' || fieldTestedCategories[categoryId] === true
                                                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm ring-2 ring-emerald-400/40'
                                                        : 'bg-white dark:bg-slate-700 hover:bg-emerald-50 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 shadow-2xs'
                                                }`}
                                            >
                                                <span>✓ تمت التجربة (سليمة)</span>
                                            </button>

                                            <button
                                                type="button"
                                                disabled={isLocked}
                                                onClick={() => {
                                                    const isCurrentlyNotTested = fieldTestedCategories[categoryId] === 'not_tested';
                                                    handleSetFieldTestStatus(categoryId, isCurrentlyNotTested ? null : 'not_tested');
                                                }}
                                                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                                                    fieldTestedCategories[categoryId] === 'not_tested'
                                                        ? 'bg-red-600 hover:bg-red-700 text-white shadow-sm ring-2 ring-red-400/40'
                                                        : 'bg-white dark:bg-slate-700 hover:bg-red-50 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 shadow-2xs'
                                                }`}
                                            >
                                                <span>✕ بدون تجربة ميدانية</span>
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                <Modal isOpen={isFindingModalOpen} onClose={() => setIsFindingModalOpen(false)} title={`إضافة بنود في: ${activeCategory?.name}`} size="4xl">
                    <BatchFindingEntry
                        categoryId={activeTab}
                        availableFindings={availableFindings}
                        existingFindingIds={structuredFindings.filter(sf => sf.categoryId === activeTab).map(sf => sf.findingId)}
                        onSave={(newFindings) => {
                            const expandedFindings: StructuredFinding[] = [];
                            newFindings.forEach(f => {
                                const original = predefinedFindings.find(p => p.id === f.findingId);
                                if (original?.is_bundle && original.linked_finding_ids) {
                                    original.linked_finding_ids.forEach(lid => {
                                        const linked = predefinedFindings.find(p => p.id === lid);
                                        if (linked) expandedFindings.push({ findingId: lid, findingName: linked.name, value: original.bundle_default_value || '', categoryId: activeTab, status: 'saving' });
                                    });
                                } else {
                                    expandedFindings.push({ findingId: f.findingId, findingName: original?.name || '', value: f.value, categoryId: activeTab, status: 'saving' });
                                }
                            });
                            const currentFindings = inspectionDataRef.current.structuredFindings;
                            const existingIds = new Set(currentFindings.map(sf => sf.findingId));
                            const uniqueInState = expandedFindings.filter(f => !existingIds.has(f.findingId));

                            const finalUniqueFindings: StructuredFinding[] = [];
                            const seen = new Set<string>();
                            uniqueInState.forEach(f => {
                                if (!seen.has(f.findingId)) {
                                    seen.add(f.findingId);
                                    finalUniqueFindings.push(f);
                                }
                            });

                            if (finalUniqueFindings.length > 0) {
                                const nowTs = Date.now();
                                lastInteractionRef.current = nowTs;
                                finalUniqueFindings.forEach(f => {
                                    recentlyAddedFindingIdsRef.current.set(f.findingId, nowTs);
                                    deletedFindingIdsRef.current.delete(f.findingId);
                                    pendingFindingDeletesRef.current.delete(f.findingId);
                                    pendingFindingUpsertsRef.current.set(f.findingId, { finding: f, ts: nowTs });
                                });

                                const nextFindings = [...currentFindings, ...finalUniqueFindings];
                                inspectionDataRef.current.structuredFindings = nextFindings;
                                setStructuredFindings(nextFindings);

                                // LOGGING THE ADDITION
                                const categoryName = activeCategory?.name || 'قسم غير معروف';
                                const addedNames = finalUniqueFindings.map(f => f.findingName);
                                const namesPreview = addedNames.slice(0, 3).join('، ') + (addedNames.length > 3 ? '...' : '');
                                const newLog = createActivityLog('إضافة بنود فحص', `تمت إضافة ${finalUniqueFindings.length} بند/بنود إلى قسم "${categoryName}" تشمل: ${namesPreview}`);
                                const nextLogs = newLog ? [newLog, ...inspectionDataRef.current.activityLog] : inspectionDataRef.current.activityLog;
                                if (newLog) {
                                    inspectionDataRef.current.activityLog = nextLogs;
                                    setActivityLog(nextLogs);
                                }

                                setHasUnsavedChanges(true);
                                hasUnsavedChangesRef.current = true;
                                performSave(false, undefined, { structuredFindings: nextFindings, activityLog: nextLogs }).catch(() => {});
                            }
                            setIsFindingModalOpen(false);
                        }}
                        onClose={() => setIsFindingModalOpen(false)}
                    />
                </Modal>
            </div >
        )
    };

    const isMultiSelectActive = Object.values(multiSelectMode).some(Boolean);
    const activeMultiSelectSection = Object.keys(multiSelectMode).find(key => multiSelectMode[key]);
    const numSelectedInActiveSection = activeMultiSelectSection ? (selectedNoteIds[activeMultiSelectSection]?.size || 0) : 0;

    const formatLogTimestamp = (timestamp: string) => {
        const logDate = new Date(timestamp);
        const now = new Date();
        const diffSeconds = (now.getTime() - logDate.getTime()) / 1000;

        if (diffSeconds < 60 && diffSeconds >= 0) {
            return { datePart: 'الآن', timePart: '' };
        }

        const datePart = logDate.toLocaleDateString('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).replace(/-/g, ' / ');
        const timePart = logDate.toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' });

        return { datePart, timePart };
    };

    return (
        <div className="flex flex-col h-full relative">

            {/* Current Request Collapsible Side Drawer */}
            {request && (
                <CurrentRequestDrawer
                    request={request}
                    carDetails={{
                        ...carDetails,
                        plateNumber: car?.plate_number,
                    }}
                    client={client}
                    inspectionType={inspectionType}
                    canViewPrice={can('view_request_price_in_fill')}
                />
            )}

            <FillRequestHeader
                request={request}
                carDetails={carDetails}
                isLocked={isLocked}
                isSubmitting={isSubmitting}
                themeColor={themeColor}
                onGoBack={handleGoBack}
                onOpenTechnicianModal={() => {
                    setTechnicianModalTarget({ id: 'ALL', name: 'كامل الطلب' });
                    setIsTechnicianModalOpen(true);
                }}
                onSave={handleSave}
                onOpenActivityLog={() => setIsActivityDrawerOpen(true)}
                onOpenInfoModal={() => setIsInfoModalOpen(true)}
            />

            {/* Top Alerts */}
            {isLockedByStatus && (
                <div className="w-full bg-green-500 text-white text-center py-2 font-bold shadow-md z-30">
                    <div className="flex items-center justify-center gap-2">
                        <CheckCircleIcon className="w-5 h-5" />
                        هذا الطلب مكتمل ولا يمكن تعديله
                    </div>
                </div>
            )}
            {isLocked && !isLockedByStatus && (
                 <div className="w-full bg-orange-500 text-white text-center py-2 font-bold shadow-md z-30">
                    <div className="flex items-center justify-center gap-2">
                        <AlertTriangleIcon className="w-5 h-5" />
                        تنبيه: تم تفعيل (تقرير يدوي)، التعديل الإلكتروني مقفل
                    </div>
                </div>
            )}
            {request.report_stamps?.includes('CUSTOMER_REQUEST_INCOMPLETE') && (
                <div className="w-full bg-red-500 text-white text-center py-2 font-bold shadow-md z-30">
                    <div className="flex items-center justify-center gap-2">
                        <AlertTriangleIcon className="w-5 h-5" />
                        تنبيه: التقرير مختوم بـ "لم يكتمل الفحص بطلب العميل"
                    </div>
                </div>
            )}
            {activePeersOnRequest.length > 0 && !isLocked && (
                <div className="w-full bg-indigo-50 dark:bg-indigo-950/60 border-b border-indigo-200 dark:border-indigo-800/70 text-indigo-900 dark:text-indigo-200 text-xs sm:text-sm py-1.5 px-4 flex items-center justify-center gap-2 z-20">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse flex-shrink-0" />
                    <span className="font-semibold">
                        يعمل معك الآن على هذا الطلب: {activePeersOnRequest.map(p => p.name).join('، ')}
                    </span>
                </div>
            )}


            <div className="sticky top-0 z-30 bg-[#f8fafc]/95 dark:bg-slate-800/95 backdrop-blur-sm border-b dark:border-slate-700 shadow-md flex-shrink-0">
                <div className="p-2 overflow-x-auto no-scrollbar">
                    <nav className="flex gap-2 min-w-max justify-center">
                        {visibleFindingCategories.map(category => {
                            const findingsCount = structuredFindings.filter(sf => sf.categoryId === category.id).length;
                            const notesCount = (categoryNotes[category.id] || []).length;
                            const totalCount = findingsCount + notesCount;
                            const isActive = activeTab === category.id;

                            return (
                                <button key={category.id} onClick={() => handleTabSwitch(category.id)} className={`flex items-center gap-2 whitespace-nowrap py-2 px-4 rounded-lg font-semibold text-sm transition-all duration-200 ${isActive ? `bg-${themeColor}-600 text-white shadow-md transform scale-105 animate-active-tab` : 'bg-white border border-slate-200 dark:border-slate-600 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-600'}`}>
                                    {isActive && isLoadingTab ? <RefreshCwIcon className="w-4 h-4 animate-spin" /> : <Icon name="findings" className="w-4 h-4" />}
                                    <span>{category.name}</span>
                                    {totalCount > 0 && <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${isActive ? `bg-white text-${themeColor}-600` : 'bg-slate-100 dark:bg-slate-600 text-slate-500 dark:text-slate-400'}`}>{totalCount}</span>}
                                </button>
                            );
                        })}
                        <button key="general-notes" onClick={() => handleTabSwitch('general-notes')} className={`flex items-center gap-2 whitespace-nowrap py-2 px-4 rounded-lg font-semibold text-sm transition-all duration-200 ${activeTab === 'general-notes' ? `bg-${themeColor}-600 text-white shadow-md transform scale-105 animate-active-tab` : 'bg-white border border-slate-200 dark:border-slate-600 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-600'}`}>
                            <span>ملاحظات عامة</span>
                            {visibleGeneralNotes.length > 0 && <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${activeTab === 'general-notes' ? `bg-white text-${themeColor}-600` : 'bg-slate-100 dark:bg-slate-600 text-slate-500 dark:text-slate-400'}`}>{visibleGeneralNotes.length}</span>}
                        </button>
                        <button key="gallery" onClick={() => handleTabSwitch('gallery')} className={`flex items-center gap-2 whitespace-nowrap py-2 px-4 rounded-lg font-semibold text-sm transition-all duration-200 ${activeTab === 'gallery' ? `bg-${themeColor}-600 text-white shadow-md transform scale-105 animate-active-tab` : 'bg-white border border-slate-200 dark:border-slate-600 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-600'}`}>
                            <span>المعرض</span>
                        </button>
                    </nav>
                </div>
            </div>

            {/* Scrollable Content Area */}
            <div
                ref={contentRef}
                onScroll={handleScroll} // Added Scroll Handler
                className="flex-1 overflow-y-auto bg-[#f8fafc] dark:bg-slate-800 p-4 sm:p-6 pb-4 relative scroll-smooth overflow-x-hidden"
                style={{ paddingBottom: `${footerHeight + 180}px` }}
            >
                {isLoadingTab || (isFetchingRequest && !isInitialDataLoaded) ? (
                    <div className="flex flex-col items-center justify-center h-64 text-slate-500">
                        <RefreshCwIcon className={`w-10 h-10 animate-spin text-${themeColor}-500 mb-4`} />
                        <p className="font-bold text-sm">جاري جلب ملاحظات وبيانات الطلب من السيرفر...</p>
                    </div>
                ) : (
                    <div className="max-w-6xl mx-auto w-full">
                        {activeTab === 'gallery' && <ImageGallery images={allImages} onImageClick={openImagePreview} />}
                        {activeTab === 'general-notes' && (
                            <div className="flex flex-col h-auto">
                                <div className="flex justify-between items-center p-3 bg-slate-100 dark:bg-slate-800 border dark:border-slate-700 rounded-t-xl shadow-sm">
                                    <div className="flex items-center gap-3">
                                        <h4 className="text-lg font-bold text-slate-800 dark:text-slate-200">الملاحظات العامة ({visibleGeneralNotes.length})</h4>
                                        {visibleGeneralNotes.length > 0 && can('manage_notes') && !isLocked && (
                                            <>
                                                <button onClick={handleDeleteAllGeneralNotes} className="text-red-500" title="حذف جميع الملاحظات العامة"><Icon name="delete" className="w-5 h-5" /></button>
                                            </>
                                        )}
                                    </div>
                                    {can('manage_notes') && !isLocked && visibleGeneralNotes.length > 0 && (
                                        <div className="flex items-center gap-2">
                                            {/* Reorder Button */}
                                            {visibleGeneralNotes.length > 1 && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (reorderMode['general']) {
                                                            handleSaveReorder('general');
                                                        } else {
                                                            handleStartReorder('general', generalNotes);
                                                        }
                                                    }}
                                                    className={`flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg transition-all border shadow-xs ${
                                                        reorderMode['general']
                                                            ? 'bg-amber-600 text-white border-amber-600 ring-2 ring-amber-300 dark:ring-amber-900 shadow-sm'
                                                            : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-amber-50 dark:hover:bg-amber-900/30 hover:text-amber-600'
                                                    }`}
                                                    title="ترتيب الملاحظات"
                                                >
                                                    <ArrowUpDown className="w-3.5 h-3.5" />
                                                    <span>{reorderMode['general'] ? 'حفظ الترتيب' : 'ترتيب الملاحظات'}</span>
                                                </button>
                                            )}

                                            {/* Move Button */}
                                            <button
                                                type="button"
                                                onClick={() => toggleMoveMode('general')}
                                                className={`flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-lg transition-all border shadow-xs ${
                                                    moveMode['general']
                                                        ? 'bg-blue-600 text-white border-blue-600 ring-2 ring-blue-300 dark:ring-blue-900 shadow-sm'
                                                        : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-600 hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:text-blue-600'
                                                }`}
                                                title="نقل ملاحظات"
                                            >
                                                <FolderInput className="w-3.5 h-3.5" />
                                                <span>{moveMode['general'] ? 'إلغاء وضع النقل' : 'نقل ملاحظات'}</span>
                                            </button>

                                            {multiSelectMode['general'] && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleToggleSelectAll('general', visibleGeneralNotes)}
                                                    className="text-xs text-blue-600 dark:text-blue-400 hover:underline font-bold px-2 py-1 bg-blue-50 dark:bg-blue-900/30 rounded-lg transition-colors"
                                                >
                                                    {selectedNoteIds['general']?.size === visibleGeneralNotes.length ? 'إلغاء تحديد الكل' : 'تحديد الكل'}
                                                </button>
                                            )}
                                            <Button size="sm" variant={multiSelectMode['general'] ? 'primary' : 'secondary'} onClick={() => toggleMultiSelect('general')}>
                                                {multiSelectMode['general'] ? 'إلغاء التحديد' : 'تحديد متعدد'}
                                            </Button>
                                        </div>
                                    )}
                                </div>
                                <div className="bg-[#f8fafc] dark:bg-slate-900/50 p-2 sm:p-4 border-x border-b rounded-b-xl h-auto custom-scrollbar pb-12">
                                    {/* Reorder Mode Banner for General Notes */}
                                    {reorderMode['general'] && (
                                        <div className="fixed top-14 sm:top-16 left-1/2 -translate-x-1/2 z-[100] w-[92%] sm:w-auto max-w-2xl bg-amber-50/95 dark:bg-slate-900/95 backdrop-blur-xl border-2 border-amber-500 rounded-2xl p-3.5 shadow-2xl flex flex-col sm:flex-row items-center justify-between gap-3 animate-slide-in-down">
                                            <div className="flex items-center gap-2">
                                                <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse"></span>
                                                <div>
                                                    <span className="text-xs sm:text-sm font-bold text-amber-900 dark:text-amber-100">
                                                        وضع ترتيب الملاحظات العامة نشط
                                                    </span>
                                                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                                                        اسحب الملاحظة من المقبض = أو استخدم الأسهم ↑ ↓ لتعديل الترتيب، ثم اضغط حفظ
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-2 self-end sm:self-auto">
                                                <button
                                                    type="button"
                                                    onClick={() => handleSaveReorder('general')}
                                                    className="flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 bg-green-600 hover:bg-green-700 text-white rounded-lg shadow-sm transition-all active:scale-95 cursor-pointer"
                                                >
                                                    <Check className="w-4 h-4" />
                                                    <span>حفظ الترتيب</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleCancelReorder('general')}
                                                    className="flex items-center gap-1 text-xs font-semibold px-2.5 py-1.5 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 rounded-lg transition-colors cursor-pointer"
                                                >
                                                    <X className="w-3.5 h-3.5" />
                                                    <span>إلغاء</span>
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    {/* Move Mode Toolbar for General Notes */}
                                    {moveMode['general'] && (
                                        <div className="fixed top-14 sm:top-16 left-1/2 -translate-x-1/2 z-[100] w-[92%] sm:w-auto max-w-3xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border-2 border-blue-500 rounded-2xl p-3.5 shadow-2xl flex flex-col sm:flex-row items-center justify-between gap-3 animate-slide-in-down">
                                            <div className="flex items-center gap-3">
                                                <div className="flex items-center gap-2">
                                                    <input
                                                        type="checkbox"
                                                        id="select-all-move-general"
                                                        checked={(selectedNoteIds['general']?.size || 0) === visibleGeneralNotes.length && visibleGeneralNotes.length > 0}
                                                        onChange={() => handleToggleSelectAll('general', visibleGeneralNotes)}
                                                        className="w-4 h-4 text-blue-600 rounded border-slate-300 dark:border-slate-600 focus:ring-blue-500 cursor-pointer accent-blue-600"
                                                    />
                                                    <label htmlFor="select-all-move-general" className="text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                                                        تحديد الكل
                                                    </label>
                                                </div>
                                                <span className="text-xs px-2.5 py-1 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300 font-bold">
                                                    تم تحديد {selectedNoteIds['general']?.size || 0} ملاحظة
                                                </span>
                                            </div>

                                            <div className="flex items-center flex-wrap gap-2">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="text-xs font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap">نقل إلى:</span>
                                                    <select
                                                        value={selectedMoveTargetCategory['general'] || ''}
                                                        onChange={(e) => setSelectedMoveTargetCategory(prev => ({ ...prev, general: e.target.value }))}
                                                        className="text-xs font-semibold bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg px-2.5 py-1.5 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 outline-none"
                                                    >
                                                        <option value="">-- اختر القسم المستهدف --</option>
                                                        {getTargetCategoriesForSection('general').map(target => (
                                                            <option key={target.id} value={target.id}>
                                                                {target.name}
                                                            </option>
                                                        ))}
                                                    </select>
                                                </div>

                                                <button
                                                    type="button"
                                                    disabled={!selectedNoteIds['general']?.size || !selectedMoveTargetCategory['general']}
                                                    onClick={() => handleBulkMoveNotes('general', selectedMoveTargetCategory['general'])}
                                                    className={`flex items-center gap-1.5 text-xs font-bold px-3.5 py-1.5 rounded-lg transition-all shadow-sm ${
                                                        selectedNoteIds['general']?.size && selectedMoveTargetCategory['general']
                                                            ? 'bg-blue-600 hover:bg-blue-700 text-white active:scale-95 cursor-pointer'
                                                            : 'bg-slate-200 dark:bg-slate-700 text-slate-400 dark:text-slate-500 cursor-not-allowed'
                                                    }`}
                                                >
                                                    <FolderInput className="w-3.5 h-3.5" />
                                                    <span>تنفيذ النقل</span>
                                                </button>

                                                <button
                                                    type="button"
                                                    onClick={() => toggleMoveMode('general')}
                                                    className="text-xs font-semibold px-2.5 py-1.5 bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-600 rounded-lg border border-slate-200 dark:border-slate-600 transition-colors cursor-pointer"
                                                >
                                                    إلغاء
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    {visibleGeneralNotes.length > 0 ? (
                                        <ul className="space-y-3 mt-4">
                                            {renderNotes(generalNotes, 'general')}
                                        </ul>
                                    ) : <div className="text-center py-8 text-slate-400">لا توجد ملاحظات عامة.</div>}
                                </div>
                            </div>
                        )}
                        {activeTab !== 'general-notes' && activeTab !== 'gallery' && renderFindingsForCategory(activeTab)}
                    </div>
                )}
            </div>

            {/* Scroll To Top Button - Moved to Left-4 and adjusted bottom for mobile compatibility */}
            {showScrollTop && (
                <button
                    onClick={scrollToTop}
                    className={`fixed bottom-[220px] sm:bottom-48 left-4 sm:right-4 sm:left-auto z-50 p-3 bg-${themeColor}-600 text-white rounded-full shadow-lg hover:bg-${themeColor}-700 transition-all animate-scale-in`}
                    title="للأعلى"
                >
                    <ChevronDownIcon className="w-6 h-6 transform rotate-180" />
                </button>
            )}

            {/* Footer Container */}
            <div ref={footerRef} className="fixed bottom-0 left-0 right-0 z-40">
                {isMultiSelectActive && activeMultiSelectSection ? (
                    <div className="bg-white dark:bg-slate-800 shadow-[0_-10px_30px_-15px_rgba(0,0,0,0.1)] border-t dark:border-slate-700 p-3 animate-slide-in-up">
                        <div className="container mx-auto flex flex-wrap justify-between items-center max-w-6xl gap-3">
                            <div className="flex items-center gap-2">
                                <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                                    {numSelectedInActiveSection > 0
                                        ? `تم تحديد ${numSelectedInActiveSection} ملاحظة`
                                        : 'حدد الملاحظات للنقل أو التلوين'}
                                </span>
                            </div>

                            <div className="flex items-center flex-wrap gap-2 sm:gap-3">
                                {/* Bulk Move to Category Dropdown */}
                                <div className="relative bulk-move-dropdown-container">
                                    <button
                                        type="button"
                                        disabled={numSelectedInActiveSection === 0}
                                        onClick={() => setIsBulkMoveDropdownOpen(prev => !prev)}
                                        className={`px-3 py-1.5 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-all shadow-sm ${
                                            numSelectedInActiveSection > 0
                                                ? 'bg-blue-600 text-white hover:bg-blue-700 active:scale-95'
                                                : 'bg-slate-100 text-slate-400 dark:bg-slate-700 dark:text-slate-500 cursor-not-allowed'
                                        }`}
                                        title="نقل الملاحظات المحددة إلى قسم آخر"
                                    >
                                        <FolderInput className="w-4 h-4" />
                                        <span>نقل إلى قسم</span>
                                        <ChevronDownIcon className={`w-3.5 h-3.5 transition-transform ${isBulkMoveDropdownOpen ? 'rotate-180' : ''}`} />
                                    </button>

                                    {isBulkMoveDropdownOpen && numSelectedInActiveSection > 0 && (
                                        <div
                                            className="absolute bottom-full mb-2 right-0 w-56 bg-white dark:bg-slate-800 rounded-xl shadow-2xl border border-slate-200 dark:border-slate-700 py-1.5 z-50 animate-scale-in"
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            <div className="px-3 py-1.5 text-xs font-bold text-slate-400 dark:text-slate-500 border-b dark:border-slate-700 mb-1">
                                                نقل {numSelectedInActiveSection} ملاحظة إلى:
                                            </div>
                                            <div className="max-h-56 overflow-y-auto custom-scrollbar">
                                                {getTargetCategoriesForSection(activeMultiSelectSection).map(target => (
                                                    <button
                                                        key={target.id}
                                                        type="button"
                                                        onClick={() => handleBulkMoveNotes(activeMultiSelectSection, target.id)}
                                                        className="w-full text-right px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:text-blue-600 dark:hover:text-blue-400 flex items-center justify-between transition-colors"
                                                    >
                                                        <span>{target.name}</span>
                                                        <ArrowLeft className="w-3.5 h-3.5 text-slate-400" />
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>

                                <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 mx-0.5"></div>

                                {/* Highlight Colors Palette */}
                                <div className="flex items-center gap-1.5">
                                    {(Object.keys(highlightColors) as HighlightColor[]).map(color => (
                                        <button
                                            key={color}
                                            type="button"
                                            onClick={() => applyColorToSelectedNotes(color)}
                                            className={`w-6 h-6 sm:w-7 sm:h-7 rounded-full transition-all ${highlightColors[color].bg} hover:scale-110 ring-2 ring-transparent hover:ring-slate-400`}
                                            title={highlightColors[color].name}
                                        />
                                    ))}
                                    <button
                                        type="button"
                                        onClick={() => applyColorToSelectedNotes(null)}
                                        className="w-6 h-6 sm:w-7 sm:h-7 rounded-full border dark:border-slate-500 bg-white dark:bg-slate-600 flex items-center justify-center hover:scale-110 transition-transform ring-2 ring-transparent hover:ring-slate-400"
                                        title="إزالة اللون"
                                    >
                                        <XIcon className="w-4 h-4 text-slate-500 dark:text-slate-300" />
                                    </button>
                                </div>

                                <div className="h-6 w-px bg-slate-200 dark:bg-slate-700 mx-0.5"></div>

                                <Button size="sm" variant="secondary" onClick={() => toggleMultiSelect(activeMultiSelectSection)}>
                                    تم
                                </Button>
                            </div>
                        </div>
                    </div>
                ) : isLockedByStatus ? (
                    <div className="fixed bottom-0 left-0 right-0 z-50 bg-white dark:bg-slate-900 border-t dark:border-slate-800 shadow-[0_-4px_20px_rgba(0,0,0,0.05)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.2)] p-4 sm:p-6 transition-all duration-300">
                        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
                            <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300">
                                <div className="w-10 h-10 rounded-full bg-green-100 dark:bg-green-900/30 flex items-center justify-center text-green-600 dark:text-green-400 shrink-0">
                                    <CheckCircleIcon className="w-6 h-6" />
                                </div>
                                <div>
                                    <h3 className="font-bold text-lg">الطلب مكتمل</h3>
                                    <p className="text-sm opacity-80">لا يمكن التعديل على الطلب في الوقت الحالي.</p>
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
                                {can('change_request_status') && (
                                    <Button variant="secondary" onClick={handleReopen} className="flex-1 sm:flex-none border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300">
                                        إعادة فتح الطلب
                                    </Button>
                                )}
                                <Button variant="secondary" onClick={() => setIsReviewModalOpen(true)} className="flex-1 sm:flex-none bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-900/30 dark:text-blue-400 dark:hover:bg-blue-900/50">
                                    مراجعة
                                </Button>
                                {can('print_request') && (
                                    <Button onClick={handlePreviewAndPrint} disabled={printSaveModalState !== 'idle'} className="flex-1 sm:flex-none bg-purple-600 hover:bg-purple-700 text-white shadow-md hover:shadow-lg transition-all">
                                        طباعة التقرير
                                    </Button>
                                )}
                            </div>
                        </div>
                    </div>
                ) : (
                    <StickyNoteInput
                        onAddNote={handleAddNote}
                        activeTabId={activeTab}
                        customFindingCategories={customFindingCategories}
                        canManageNotes={can('manage_notes')}
                        isLocked={isLockedByStatus}
                        isHandwritten={isHandwrittenChecked}
                        focusRingClass={focusRingClass}
                        openImagePreview={openImagePreview}
                        onReview={() => setIsReviewModalOpen(true)}
                        onPrint={handlePreviewAndPrint}
                        onComplete={can('mark_request_complete') ? handleComplete : undefined}
                        isCompleting={isCompleting}
                        isPrintPreparing={printSaveModalState !== 'idle'}
                        onToggleStamp={handleToggleStamp}
                        reportStamps={request?.report_stamps}
                        canChangeStatus={!isLockedByStatus && can('change_request_status')}
                        canPrint={can('print_request')}
                        allTabsInOrder={allTabsInOrder}
                        onNextTab={handleNextTab}
                        onPrevTab={handlePrevTab}
                        activeNoteStage={activeNoteStage}
                        onChangeNoteStage={setActiveNoteStage}
                    />
                )}
            </div>

            {/* Error Alert Banner */}
            {errorCount > 0 && (
                <div className="fixed left-0 right-0 z-40 px-4" style={{ bottom: `${footerHeight + 90}px` }}>
                    <div className="bg-red-500 text-white p-3 rounded-xl shadow-lg flex justify-between items-center max-w-4xl mx-auto animate-slide-in-up border border-red-600">
                        <div className="flex items-center gap-2">
                            <WifiOffIcon className="w-5 h-5 animate-pulse" />
                            <span className="font-bold text-sm">فشل حفظ {errorCount} تغييرات</span>
                        </div>
                        <button onClick={handleRetryAll} className="bg-white text-red-600 px-4 py-1.5 rounded-lg font-bold text-sm hover:bg-red-50 transition-colors shadow-sm">
                            إعادة المحاولة للكل
                        </button>
                    </div>
                </div>
            )}

            <Modal isOpen={isEditNoteModalOpen} onClose={() => setIsEditNoteModalOpen(false)} title="تعديل الملاحظة" size="lg">
                <div>
                    <textarea value={modalNoteData.text} onChange={e => setModalNoteData(p => ({ ...p, text: e.target.value.toUpperCase() }))} className="w-full p-2 border rounded-md dark:bg-slate-900/50 dark:border-slate-600 text-lg uppercase" rows={4} />

                    {/* Stage Selection if enabled in settings for this category */}
                    {editingNote?.categoryId && editingNote.categoryId !== 'general' && !!settings.reportSettings.categoryFieldNotesEnabled?.[editingNote.categoryId] && (
                        <div className="mt-4 flex items-center justify-between p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700">
                            <div>
                                <label className="block text-sm font-bold text-slate-700 dark:text-slate-200">تصنيف القسم داخل التبويب:</label>
                                <span className="text-xs text-slate-500 dark:text-slate-400">حدد هل تتبع الملاحظة الفحص الفني أم قسم ({settings.reportSettings.categoryFieldNotesTitles?.[editingNote.categoryId] || 'الملاحظات الميدانية'})</span>
                            </div>
                            <div className="inline-flex items-center p-1 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xs">
                                <button
                                    type="button"
                                    onClick={() => setModalNoteData(p => ({ ...p, stage: 'workshop' }))}
                                    className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-bold transition-all ${
                                        modalNoteData.stage !== 'field'
                                            ? 'bg-blue-600 text-white shadow-xs'
                                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                                    }`}
                                >
                                    <span>فحص فني</span>
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setModalNoteData(p => ({ ...p, stage: 'field' }))}
                                    className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-bold transition-all ${
                                        modalNoteData.stage === 'field'
                                            ? 'bg-emerald-600 text-white shadow-xs'
                                            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
                                    }`}
                                >
                                    <span>{settings.reportSettings.categoryFieldNotesTitles?.[editingNote.categoryId] || 'ميداني'}</span>
                                </button>
                            </div>
                        </div>
                    )}

                    <div className="flex items-center gap-4 mt-4">
                        <label className="text-sm font-medium text-slate-700 dark:text-slate-300 font-bold">لون التمييز:</label>
                        <div className="flex items-center gap-2">
                            {(Object.keys(highlightColors) as HighlightColor[]).map(color => (
                                <button key={color} type="button" onClick={() => setModalNoteData(p => ({ ...p, highlightColor: p.highlightColor === color ? null : color }))} className={`w-7 h-7 rounded-full transition-all ${highlightColors[color].bg} ${modalNoteData.highlightColor === color ? `ring-2 ring-offset-2 dark:ring-offset-slate-900 ${highlightColors[color].ring}` : 'hover:scale-110'}`} title={highlightColors[color].name} />
                            ))}
                        </div>
                    </div>

                    <div className="mt-6 border-t dark:border-slate-700 pt-4">
                        <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-2 font-bold">الصورة المرفقة:</label>
                        <div className="flex items-center gap-4">
                            {modalNoteData.image ? (
                                <div className="relative group">
                                    <img src={modalNoteData.image} loading="lazy" decoding="async" className="w-24 h-24 object-cover rounded-xl border shadow-md" alt="معاينة" />
                                    <button onClick={() => { setModalNoteData(p => ({ ...p, image: null })); setModalNoteFile(null); }} className="absolute -top-2 -right-2 bg-red-500 text-white rounded-full p-1.5 shadow-lg hover:bg-red-600 hover:scale-110 transition-all border-2 border-white dark:border-slate-800">
                                        <XIcon className="w-4 h-4" />
                                    </button>
                                </div>
                            ) : (
                                <label className="flex flex-col items-center justify-center w-24 h-24 border-2 border-dashed border-slate-300 dark:border-slate-600 rounded-xl cursor-pointer hover:border-blue-500 hover:bg-blue-50 dark:hover:bg-slate-800 transition-all group overflow-hidden">
                                    <div className="flex flex-col items-center justify-center py-5">
                                        <div className="p-2 rounded-full bg-slate-100 dark:bg-slate-700 group-hover:scale-110 group-hover:bg-blue-100 dark:group-hover:bg-blue-900/30 transition-all">
                                            <Icon name="gallery" className="w-6 h-6 text-slate-400 group-hover:text-blue-500" />
                                        </div>
                                        <p className="text-[10px] mt-2 font-bold text-slate-500 group-hover:text-blue-600">رفع صورة</p>
                                    </div>
                                    <input type="file" className="hidden" accept="image/*" onChange={(e) => {
                                        const file = e.target.files?.[0];
                                        if (file) {
                                            setModalNoteFile(file);
                                            const reader = new FileReader();
                                            reader.onload = (ev) => setModalNoteData(p => ({ ...p, image: ev.target?.result as string }));
                                            reader.readAsDataURL(file);
                                        }
                                    }} />
                                </label>
                            )}
                            <div className="flex-1 text-xs text-slate-500 dark:text-slate-400 leading-tight">
                                <p>يمكنك تغيير الصورة أو إضافتها للملاحظة. الحد الأقصى للجودة 5 ميجا.</p>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="flex justify-end gap-2 pt-4 mt-4 border-t dark:border-slate-700">
                    <Button variant="secondary" onClick={() => setIsEditNoteModalOpen(false)}>إلغاء</Button>
                    <Button onClick={handleSaveEditedNote} disabled={isUploading}>{isUploading ? 'جاري الحفظ...' : 'حفظ التعديلات'}</Button>
                </div>
            </Modal>

            <ReviewModeModal
                isOpen={isReviewModalOpen}
                onClose={() => setIsReviewModalOpen(false)}
                request={liveRequestForReview || request}
                categories={customFindingCategories}
                predefinedFindings={predefinedFindings}
                onUpdateNote={handleUpdateNoteFromReview}
                onUpdateFinding={handleUpdateFindingFromReview}
                onDelete={handleDeleteFromReview}
                apiKey={settings.geminiApiKey}
                addNotification={addNotification}
                showConfirmModal={showConfirmModal}
            />

            <Modal isOpen={isPreviewModalOpen} onClose={() => setIsPreviewModalOpen(false)} size="4xl" title="معاينة الصورة">{previewImageUrl && <img src={previewImageUrl} alt="معاينة مكبرة" className="max-w-full max-h-[80vh] mx-auto" />}</Modal>
            <TechnicianSelectionModal 
                isOpen={isTechnicianModalOpen} 
                onClose={() => setIsTechnicianModalOpen(false)} 
                request={request} 
                categoryId={technicianModalTarget?.id || ''} 
                categoryName={technicianModalTarget?.name || ''} 
                onSaveSuccess={() => {
                    if (request?.id) {
                        fetchAndUpdateSingleRequest(request.id);
                    }
                }}
            />
            <Modal isOpen={isReviewPromptModalOpen} onClose={() => setIsReviewPromptModalOpen(false)} title="طلب تقييم من العميل" size="md">
                <div className="space-y-4">
                    <div className="bg-blue-50 dark:bg-blue-900/20 p-4 rounded-xl border border-blue-100 dark:border-blue-800">
                        <div className="flex items-start gap-3">
                            <div className="p-2 bg-blue-100 dark:bg-blue-800 rounded-full text-blue-600 dark:text-blue-300 shrink-0">
                                <WhatsappIcon className="w-5 h-5" />
                            </div>
                            <div>
                                <h4 className="font-bold text-blue-800 dark:text-blue-200 mb-1">إرسال رابط التقييم</h4>
                                <p className="text-sm text-blue-600 dark:text-blue-300">هل تود إرسال رسالة للعميل عبر الواتساب تطلب منه تقييم الخدمة؟</p>
                            </div>
                        </div>
                    </div>
                    
                    <div className="bg-slate-50 dark:bg-slate-800/50 p-3 rounded-lg border border-slate-200 dark:border-slate-700">
                        <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">معاينة الرسالة:</p>
                        <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                            {settings.reviewMessage?.replace('{review_link}', settings.reviewLink || '') || 'لا توجد رسالة محددة في الإعدادات.'}
                        </p>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-3 pt-4 border-t dark:border-slate-700">
                        <Button 
                            onClick={() => processCompletion(true)} 
                            disabled={isCompleting}
                            className="flex-1 bg-[#25D366] hover:bg-[#128C7E] text-white"
                            leftIcon={isProcessingWhatsApp ? <RefreshCwIcon className="w-5 h-5 animate-spin" /> : <WhatsappIcon className="w-5 h-5" />}
                        >
                            {isProcessingWhatsApp ? 'جاري الإرسال...' : 'إكمال وإرسال'}
                        </Button>
                        <Button 
                            variant="secondary" 
                            disabled={isCompleting}
                            onClick={() => processCompletion(false)} 
                            className="flex-1"
                        >
                            {isCompleting && !isProcessingWhatsApp ? 'جاري الحفظ...' : 'إكمال فقط'}
                        </Button>
                    </div>
                </div>
            </Modal>

            <Modal isOpen={isInfoModalOpen} onClose={() => setIsInfoModalOpen(false)} title="تفاصيل الطلب" size="lg">
                <div className="space-y-6">
                    {/* Header Stats */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-slate-50 dark:bg-slate-700/50 p-4 rounded-xl border dark:border-slate-600">
                        <div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">رقم الطلب</p>
                            <p className={`font-bold text-xl text-${themeColor}-600`}>#{request.request_number}</p>
                        </div>
                        <div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">الحالة</p>
                            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${request.status === RequestStatus.COMPLETE ? 'bg-green-100 text-green-800' :
                                request.status === RequestStatus.IN_PROGRESS ? 'bg-yellow-100 text-yellow-800' :
                                    'bg-gray-100 text-gray-800'
                                }`}>
                                {request.status}
                            </span>
                        </div>
                        <div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">تاريخ الدخول</p>
                            <p className="font-semibold text-sm">{new Date(request.created_at).toLocaleDateString('en-GB')}</p>
                        </div>
                        <div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">نوع الفحص</p>
                            <p className="font-semibold text-sm">{inspectionType?.name || 'غير محدد'}</p>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                        {/* Client Info */}
                        <div>
                            <h4 className="font-bold text-slate-800 dark:text-slate-200 border-b dark:border-slate-700 pb-2 mb-3 flex items-center gap-2">
                                <UserCircleIcon className="w-5 h-5 text-slate-400" />
                                بيانات العميل
                            </h4>
                            <div className="space-y-3">
                                <div className="flex justify-between">
                                    <span className="text-slate-500 dark:text-slate-400 text-sm">الاسم:</span>
                                    <span className="font-medium text-slate-800 dark:text-slate-200">{client?.name}</span>
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className="text-slate-500 dark:text-slate-400 text-sm">رقم الجوال:</span>
                                    <div className="flex items-center gap-2">
                                        <span className="font-medium text-slate-800 dark:text-slate-200 font-mono tracking-wider" dir="ltr">{client?.phone}</span>
                                        {client?.phone && (
                                            <button 
                                                onClick={() => sendWhatsAppMessage(client.phone.replace(/\D/g, '').replace(/^0/, '966'), '')}
                                                className="p-1.5 bg-[#25D366] text-white rounded-full hover:bg-[#128C7E] transition-colors shadow-sm"
                                                title="محادثة واتساب"
                                            >
                                                <WhatsappIcon className="w-3.5 h-3.5" />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Car Info */}
                        <div>
                            <h4 className="font-bold text-slate-800 dark:text-slate-200 border-b dark:border-slate-700 pb-2 mb-3 flex items-center gap-2">
                                <CarIcon className="w-5 h-5 text-slate-400" />
                                بيانات السيارة
                            </h4>
                            <div className="space-y-3">
                                <div className="flex justify-between">
                                    <span className="text-slate-500 dark:text-slate-400 text-sm">السيارة:</span>
                                    <span className="font-medium text-slate-800 dark:text-slate-200">{carDetails.makeNameAr} {carDetails.modelNameAr}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-slate-500 dark:text-slate-400 text-sm">الموديل (English):</span>
                                    <span className="font-medium text-slate-800 dark:text-slate-200">{carDetails.makeNameEn} {carDetails.modelNameEn}</span>
                                </div>
                                <div className="flex justify-between">
                                    <span className="text-slate-500 dark:text-slate-400 text-sm">سنة الصنع:</span>
                                    <span className="font-medium text-slate-800 dark:text-slate-200">{carDetails.year}</span>
                                </div>
                                <div className="pt-2 flex justify-center">
                                    {car?.plate_number ? (
                                        <MiniPlateDisplay plateNumber={car.plate_number} settings={settings} />
                                    ) : (
                                        <span className="text-sm text-slate-400 italic">رقم الشاصي: {car?.vin || 'غير متوفر'}</span>
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <div className="flex justify-end pt-6 mt-4 border-t dark:border-slate-700">
                    <Button onClick={() => setIsInfoModalOpen(false)}>إغلاق</Button>
                </div>
            </Modal>

            {/* Activity Log Drawer */}
            <Drawer
                isOpen={isActivityDrawerOpen}
                onClose={() => setIsActivityDrawerOpen(false)}
                title={
                    <div className="flex items-center gap-3">
                        <span className="font-bold text-lg">سجل النشاط</span>
                        {can('delete_activity_log') && activityLog.length > 0 && (
                            <button
                                onClick={handleClearActivityLog}
                                className="text-xs font-bold py-1 px-2.5 rounded-lg bg-red-50 text-red-600 dark:bg-red-950/30 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-950/50 transition-colors flex items-center gap-1 cursor-pointer"
                                title="مسح سجل النشاط بالكامل لتسريع الصفحة"
                            >
                                <TrashIcon className="w-3.5 h-3.5" />
                                <span>مسح السجل</span>
                            </button>
                        )}
                    </div>
                }
            >
                <div className="flex flex-col gap-3 w-full mb-6 border-b dark:border-slate-700 pb-4">
                    <div className="flex items-center justify-between gap-4">
                        <div className="flex items-center gap-2 w-full">
                            <div className="flex items-center gap-1.5 flex-1 min-w-0">
                                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider whitespace-nowrap hidden sm:inline">الموظف:</span>
                                <select
                                    value={activityLogFilter}
                                    onChange={(e) => setActivityLogFilter(e.target.value)}
                                    className={`text-[11px] p-1.5 pr-6 w-full rounded-lg bg-slate-100 dark:bg-slate-700 border-none focus:ring-2 focus:ring-${themeColor}-500/20 font-bold truncate`}
                                >
                                    <option value="all">الكل</option>
                                    {logParticipants.map(p => (
                                        <option key={p.id} value={p.id}>{p.name}</option>
                                    ))}
                                </select>
                            </div>
                            <div className="flex items-center gap-1.5 flex-1 min-w-0 border-r dark:border-slate-700 pr-2 mr-1">
                                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider whitespace-nowrap hidden sm:inline">القسم:</span>
                                <select
                                    value={activityLogCategoryFilter}
                                    onChange={(e) => setActivityLogCategoryFilter(e.target.value)}
                                    className={`text-[11px] p-1.5 pr-6 w-full rounded-lg bg-slate-100 dark:bg-slate-700 border-none focus:ring-2 focus:ring-${themeColor}-500/20 font-bold truncate`}
                                >
                                    <option value="all">الكل</option>
                                    {logCategories.map(cat => (
                                        <option key={cat} value={cat}>{cat}</option>
                                    ))}
                                </select>
                            </div>
                        </div>
                    </div>
                    <div className="relative">
                        <Icon name="search" className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                        <input
                            type="text"
                            value={activityLogSearch}
                            onChange={(e) => setActivityLogSearch(e.target.value)}
                            placeholder="ابحث في السجل..."
                            className={`w-full pl-9 pr-3 py-2 bg-slate-50 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-700 rounded-xl text-sm focus:ring-2 focus:ring-${themeColor}-500/20 focus:border-${themeColor}-500 transition-all font-medium`}
                        />
                    </div>
                </div>

                <div className="space-y-6 pb-20">
                    {filteredActivityLog.length > 0 ? (
                        groupLogsByDate(filteredActivityLog).map(([dateGroup, logs]) => (
                            <div key={dateGroup} className="space-y-3">
                                <div className="flex items-center gap-2 px-1">
                                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-700/50"></div>
                                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 dark:text-slate-500 px-2">{dateGroup}</span>
                                    <div className="h-px flex-1 bg-slate-200 dark:bg-slate-700/50"></div>
                                </div>
                                <div className="space-y-3">
                                    {logs.map((log, index) => {
                                        const { timePart } = formatLogTimestamp(log.timestamp);
                                        const iconData = getActionIcon(log.action);
                                        const isClickable = !!(log.link_id || log.details.includes('قسم'));

                                        return (
                                            <div
                                                key={log.id || index}
                                                onClick={() => isClickable && handleLogClick(log)}
                                                className={`group relative bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700/50 rounded-2xl p-4 shadow-sm transition-all duration-300 ${isClickable ? 'cursor-pointer hover:shadow-md hover:border-blue-300 dark:hover:border-blue-900/50 hover:bg-slate-50/50 dark:hover:bg-slate-800/80' : ''}`}
                                            >
                                                {isClickable && (
                                                    <div className="absolute top-2 left-2 opacity-0 group-hover:opacity-100 transition-opacity bg-blue-50 dark:bg-blue-900/30 text-blue-600 p-1 rounded-lg">
                                                        <Icon name="search" className="w-3 h-3" />
                                                    </div>
                                                )}
                                                <div className="flex items-start gap-4">
                                                    <div className={`flex-shrink-0 w-12 h-12 rounded-xl ${iconData.bg} flex items-center justify-center transition-transform group-hover:scale-110 duration-300`}>
                                                        {React.cloneElement(iconData.icon as React.ReactElement<{ className?: string }>, { className: `w-6 h-6 ${iconData.color}` })}
                                                    </div>
                                                    <div className="flex-1 min-w-0">
                                                        <div className="flex items-start justify-between gap-2 mb-1.5">
                                                            <div className="flex flex-col">
                                                                <h4 className="font-bold text-slate-800 dark:text-slate-200 text-[13px] leading-snug">
                                                                    {log.action}
                                                                </h4>
                                                                {log.employeeName && (
                                                                    <div className="flex items-center gap-1.5 mt-0.5 opacity-70">
                                                                        <UserCircleIcon className="w-3 h-3 text-slate-400" />
                                                                        <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                                                            {log.employeeName}
                                                                        </span>
                                                                    </div>
                                                                )}
                                                            </div>
                                                            <div className="flex flex-col items-end">
                                                                <div className="flex items-center gap-1 text-[10px] font-bold text-slate-400 dark:text-slate-500 bg-slate-50 dark:bg-slate-900/50 px-1.5 py-0.5 rounded-md">
                                                                    <Icon name="history" className="w-2.5 h-2.5" />
                                                                    {timePart || 'الآن'}
                                                                </div>
                                                            </div>
                                                        </div>

                                                        <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50/50 dark:bg-slate-900/20 p-2.5 rounded-xl border border-dashed border-slate-100 dark:border-slate-700/50 mt-2 break-words whitespace-pre-wrap">
                                                            {formatLogDetails(log.details)}
                                                        </div>

                                                        {log.imageUrl && (
                                                            <div className="mt-4 relative group/img overflow-hidden rounded-xl border dark:border-slate-700 shadow-sm">
                                                                <img
                                                                    src={log.imageUrl}
                                                                    alt="صورة النشاط"
                                                                    className="w-full max-h-48 object-cover cursor-pointer hover:scale-105 transition-transform duration-500"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        openImagePreview(log.imageUrl!);
                                                                    }}
                                                                />
                                                                <div className="absolute inset-0 bg-black/0 group-hover/img:bg-black/10 transition-colors pointer-events-none flex items-center justify-center">
                                                                    <Icon name="search" className="w-6 h-6 text-white opacity-0 group-hover/img:opacity-100 transition-opacity" />
                                                                </div>
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))
                    ) : (
                        <div className="flex flex-col items-center justify-center py-20 animate-fade-in text-center">
                            <div className="relative mb-6">
                                <div className="absolute inset-0 bg-blue-100 dark:bg-blue-900/20 rounded-full blur-2xl animate-pulse"></div>
                                <div className="relative w-24 h-24 bg-white dark:bg-slate-800 rounded-3xl flex items-center justify-center shadow-xl border dark:border-slate-700 rotate-12">
                                    <Icon name="history" className="w-12 h-12 text-blue-500 -rotate-12" />
                                </div>
                            </div>
                            <h5 className="text-lg font-bold text-slate-700 dark:text-slate-200">
                                {activityLogSearch ? 'لا توجد نتائج للبحث' : 'لا توجد أنشطة مسجلة'}
                            </h5>
                            <p className="text-sm text-slate-400 mt-2 max-w-[200px]">
                                {activityLogSearch ? 'جرب البحث بكلمات أخرى أو تغيير القسم' : 'سيتم تسجيل جميع الحركات والأنشطة هنا لسهولة التتبع'}
                            </p>
                        </div>
                    )}
                </div>
            </Drawer>

            {/* Floating Collapsible Side Drawer Handle Button for Today's Requests */}
            <button
                type="button"
                onClick={() => setIsTodayRequestsDrawerOpen(true)}
                className="hidden md:flex fixed left-0 top-60 sm:top-64 z-[45] bg-blue-600 hover:bg-blue-700 text-white py-2.5 px-2.5 rounded-r-2xl shadow-2xl items-center gap-2 transition-all duration-300 hover:pr-3.5 group cursor-pointer border-y border-r border-blue-400/40"
                title="فتح درج استعلام طلبات اليوم"
            >
                <ClipboardListIcon className="w-5 h-5 animate-pulse" />
                <span className="hidden group-hover:inline text-xs font-bold whitespace-nowrap transition-all">
                    طلبات اليوم
                </span>
            </button>

            {/* Today Requests Side Drawer */}
            <TodayRequestsDrawer
                isOpen={isTodayRequestsDrawerOpen}
                onClose={() => setIsTodayRequestsDrawerOpen(false)}
                currentRequestId={request.id}
            />

            {/* Non-dismissible Saving Before Print Overlay */}
            {printSaveModalState !== 'idle' && (
                <div className="fixed inset-0 z-[120] bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
                    <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-700 max-w-sm w-full p-6 text-center">
                        {printSaveModalState === 'saving' ? (
                            <div className="flex flex-col items-center gap-4">
                                <div className="relative w-16 h-16 flex items-center justify-center">
                                    <div className="w-16 h-16 border-4 border-purple-100 dark:border-purple-900/40 rounded-full"></div>
                                    <div className="w-16 h-16 border-4 border-purple-600 border-t-transparent rounded-full animate-spin absolute inset-0"></div>
                                    <Icon name="save" className="w-6 h-6 text-purple-600 dark:text-purple-400" />
                                </div>
                                <div>
                                    <h3 className="text-lg font-black text-slate-800 dark:text-white mb-1.5">
                                        جاري الحفظ وتجهيز التقرير...
                                    </h3>
                                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                                        يتم الآن حفظ جميع الملاحظات والصور الأخيرة لضمان ظهورها كاملة في التقرير، يرجى الانتظار...
                                    </p>
                                </div>
                            </div>
                        ) : (
                            <div className="flex flex-col items-center gap-4">
                                <div className="w-14 h-14 rounded-full bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 flex items-center justify-center">
                                    <WifiOffIcon className="w-7 h-7" />
                                </div>
                                <div>
                                    <h3 className="text-lg font-black text-slate-800 dark:text-white mb-1.5">
                                        تعذر حفظ التغييرات الأخيرة
                                    </h3>
                                    <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                                        {printSaveError || 'حدث خطأ أثناء حفظ البيانات. يرجى المحاولة مرة أخرى.'}
                                    </p>
                                </div>
                                <div className="flex flex-col sm:flex-row gap-2.5 w-full pt-2">
                                    <Button
                                        onClick={executePrintPreparation}
                                        className="flex-1 bg-purple-600 hover:bg-purple-700 text-white"
                                        leftIcon={<RefreshCwIcon className="w-4 h-4" />}
                                    >
                                        إعادة المحاولة
                                    </Button>
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            setPrintSaveModalState('idle');
                                            setPrintSaveError(null);
                                        }}
                                        className="flex-1"
                                    >
                                        إلغاء والعودة للطلب
                                    </Button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default FillRequest;
