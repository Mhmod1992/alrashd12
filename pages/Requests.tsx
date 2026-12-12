
import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import useSessionStorage from '../hooks/useSessionStorage';
import { useAppContext } from '../context/AppContext';
import { supabase } from '../lib/supabaseClient';
import { InspectionRequest, RequestStatus, Car, CarMake, CarModel, Client, PaymentType, Reservation, Employee } from '../types';
import Button from '../components/Button';
import CarSpecsSearchPanel from '../components/CarSpecsSearchPanel';
import CarIcon from '../components/icons/CarIcon';
import PlusIcon from '../components/icons/PlusIcon';
import SearchIcon from '../components/icons/SearchIcon';
import FilterIcon from '../components/icons/FilterIcon';
import Modal from '../components/Modal';
import ExportRequestsModal from '../components/ExportRequestsModal';
import ImportRequestsModal from '../components/ImportRequestsModal';
import NewRequestForm from '../components/NewRequestForm';
import RequestTable from '../components/RequestTable';
import CustomDatePicker from '../components/CustomDatePicker';
import CalendarClockIcon from '../components/icons/CalendarClockIcon';
import FileTextIcon from '../components/icons/FileTextIcon';
import RefreshCwIcon from '../components/icons/RefreshCwIcon';
import CheckCircleIcon from '../components/icons/CheckCircleIcon';
import XIcon from '../components/icons/XIcon';
import SparklesIcon from '../components/icons/SparklesIcon';
import HistoryIcon from '../components/icons/HistoryIcon';
import CreditCardIcon from '../components/icons/CreditCardIcon';
import WhatsappIcon from '../components/icons/WhatsappIcon';
import DollarSignIcon from '../components/icons/DollarSignIcon';
import AlertTriangleIcon from '../components/icons/AlertTriangleIcon';
import Icon from '../components/Icon';
import InAppScannerModal from '../components/InAppScannerModal';
import { Skeleton } from '../components/Skeleton';
import { uuidv4, timeAgo, formatPendingNumber, arabicToEnglishNumerals, getCurrentShiftRange, cleanSaudiPhoneNumber } from '../lib/utils';
import { ClientSearchInput } from '../components/ClientSearchInput';
import SmartPhoneInput from '../components/SmartPhoneInput';
import LockIcon from '../components/icons/LockIcon';
import EditIcon from '../components/icons/EditIcon';

const StatBlock: React.FC<{ title: string; count: number; icon: React.ReactElement<{ className?: string }>; color: string; }> = ({ title, count, icon, color }) => (
    <div 
        className="bg-white dark:bg-slate-800 p-4 rounded-2xl shadow-sm flex flex-col sm:flex-row items-center sm:items-start gap-3 sm:gap-4 border border-slate-100 dark:border-slate-700 relative overflow-hidden group transition-all hover:shadow-md"
    >
        {/* Subtle background tint */}
        <div 
            className="absolute inset-0 opacity-[0.03] dark:opacity-[0.07] pointer-events-none" 
            style={{ backgroundColor: color }}
        />
        
        <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-700/30 flex-shrink-0" style={{ color }}>
            {React.cloneElement(icon, { className: `w-5 h-5 sm:w-6 sm:h-6 ${icon.props.className || ''}` })}
        </div>
        
        <div className="text-center sm:text-right">
            <p className="text-[10px] sm:text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mb-0.5">{title}</p>
            <p className="text-xl sm:text-2xl font-black text-slate-800 dark:text-slate-100 font-numeric">{count}</p>
        </div>

        {/* Decorative accent line */}
        <div 
            className="absolute bottom-0 right-0 h-1 w-1/3 rounded-tl-full opacity-50"
            style={{ backgroundColor: color }}
        />
    </div>
);


// Module-level cache to preserve server-fetched data during navigation
let moduleCachedServerData: InspectionRequest[] | null = null;
let moduleCachedDateFilter = '';
let moduleCachedPaymentFilter = '';
let moduleCachedRangeStart = '';
let moduleCachedRangeEnd = '';

const Requests: React.FC = () => {
    const {
        requests, pendingRequests, convertPendingToOfficialRequest, clients, setClients, cars, setCars, carMakes, carModels, inspectionTypes, brokers, can, authUser, settings, updateSettings,
        initialRequestModalState, setInitialRequestModalState,
        searchedRequests, searchRequestByNumber, searchRequestsByCarSpecs, clearSearchedRequests, searchQuery, setSearchQuery,
        loadMoreRequests, hasMoreRequests, isLoadingMore, isRefreshing,
        page, setPage, selectedRequestId, setSelectedRequestId, addNotification, fetchRequestsByCarId, sendWhatsAppMessage, whatsappApiStatus,
        updateRequest, updateClient, employees, showConfirmModal, fetchRequestsByDateRange,
        fetchRequestByRequestNumber, reservations, updateReservationStatus, addRequest, fetchReservations,
        searchClients, addClient, addCar, searchCarMakes, searchCarModels, fetchCarModelsByMake,
        systemDefaultClient, ensureLocalClient,
        lastRemoteDeleteId, fetchRequests, fetchRequestsCount, triggerHighlight, searchReservations,
        showNewRequestSuccessModal, createActivityLog, ensureEntitiesLoaded, refreshEntitiesForRequests,
        lastUpdatedRequest, lastUpdatedClient, lastUpdatedCar, incomingRequest
    } = useAppContext();

    const [requestNumberQuery, setRequestNumberQuery] = useState('');
    const [comprehensiveQuery, setComprehensiveQuery] = useState('');
    const [waitingSearchTerm, setWaitingSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useSessionStorage<RequestStatus | 'الكل' | 'active'>('requests_status_filter', 'الكل');
    const [employeeFilter, setEmployeeFilter] = useSessionStorage<string>('requests_employee_filter', 'الكل');
    const [paymentFilter, setPaymentFilter] = useSessionStorage<PaymentType | 'الكل'>('requests_payment_filter', 'الكل');

    // Dedicated Car Specs Search State (Draft inputs + Applied search on submit)
    const [isCarSearchPanelOpen, setIsCarSearchPanelOpen] = useState(false);
    const [carSearchMake, setCarSearchMake] = useState<CarMake | null>(null);
    const [carSearchModel, setCarSearchModel] = useState<CarModel | null>(null);
    const [carSearchYear, setCarSearchYear] = useState<number | null>(null);
    const [carSearchStartDate, setCarSearchStartDate] = useState<string>('');
    const [carSearchEndDate, setCarSearchEndDate] = useState<string>('');
    const [appliedCarSearch, setAppliedCarSearch] = useState<{
        make: CarMake | null;
        model: CarModel | null;
        year: number | null;
        startDate: string;
        endDate: string;
    } | null>(null);
    const [carSearchResults, setCarSearchResults] = useState<InspectionRequest[] | null>(null);
    const [carSearchHasMore, setCarSearchHasMore] = useState(false);
    const [isCarSearching, setIsCarSearching] = useState(false);
    const [isLoadingMoreCarSearch, setIsLoadingMoreCarSearch] = useState(false);
    const carSearchSeqRef = useRef(0);

    const isCarSearchActive = appliedCarSearch !== null;
    const hasCarSearchPendingChanges = Boolean(
        appliedCarSearch && (
            (appliedCarSearch.make?.id || null) !== (carSearchMake?.id || null) ||
            (appliedCarSearch.model?.id || null) !== (carSearchModel?.id || null) ||
            (appliedCarSearch.year || null) !== (carSearchYear || null) ||
            appliedCarSearch.startDate !== carSearchStartDate ||
            appliedCarSearch.endDate !== carSearchEndDate
        )
    );
    const isSearchActive = (requestNumberQuery.trim().length > 0 || comprehensiveQuery.trim().length > 0 || isCarSearchActive);

    // Date Filter State
    const [dateFilter, setDateFilter] = useSessionStorage<'today' | 'all' | 'yesterday' | 'month' | 'range'>('requests_date_filter', 'today');
    const [rangeStartDate, setRangeStartDate] = useSessionStorage('requests_range_start', '');
    const [rangeEndDate, setRangeEndDate] = useSessionStorage('requests_range_end', '');
    const [serverFetchedData, setServerFetchedData] = useState<InspectionRequest[] | null>(() => {
        if (
            moduleCachedDateFilter === dateFilter &&
            moduleCachedPaymentFilter === paymentFilter &&
            moduleCachedRangeStart === rangeStartDate &&
            moduleCachedRangeEnd === rangeEndDate
        ) {
            return moduleCachedServerData;
        }
        return null;
    });

    useEffect(() => {
        if (serverFetchedData !== null) {
            moduleCachedServerData = serverFetchedData;
            moduleCachedDateFilter = dateFilter;
            moduleCachedPaymentFilter = paymentFilter;
            moduleCachedRangeStart = rangeStartDate;
            moduleCachedRangeEnd = rangeEndDate;
        }
    }, [serverFetchedData, dateFilter, paymentFilter, rangeStartDate, rangeEndDate]);

    const [isFetchingDateRange, setIsFetchingDateRange] = useState(false);
    const [dbTotalCount, setDbTotalCount] = useState<number | null>(null);

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isCustomDateMode, setIsCustomDateMode] = useState(false);
    const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);
    const [requestToUpdate, setRequestToUpdate] = useState<InspectionRequest | null>(null);
    const [plateDisplayLanguage, setPlateDisplayLanguage] = useSessionStorage<'ar' | 'en'>('requests_plate_lang', 'ar');
    const [isScannerOpen, setIsScannerOpen] = useState(false);
    const [showStats, setShowStats] = useState(false);

    const disableAutoSortRequests = authUser?.preferences?.disableAutoSortRequests || false;

    const handleToggleAutoSort = async (disabled: boolean) => {
        try {
            await updateSettings({ disableAutoSortRequests: disabled });
            addNotification({
                title: 'تم التحديث',
                message: disabled ? 'تم إيقاف الترتيب التلقائي للطلبات' : 'تم إعادة تفعيل الترتيب التلقائي',
                type: 'success'
            });
        } catch (error) {
            console.error('Failed to update sort preference:', error);
            addNotification({
                title: 'خطأ',
                message: 'حدث خطأ أثناء تحديث الإعدادات',
                type: 'error'
            });
        }
    };

    // Search Debounce Ref
    const searchDebounceRef = useRef<number | null>(null);
    const isFirstMount = useRef(true);

    // State for Car History Modal
    const [historyModalCar, setHistoryModalCar] = useState<{ carId: string, carName: string } | null>(null);
    const [carHistoryRequests, setCarHistoryRequests] = useState<InspectionRequest[]>([]);
    const [isLoadingHistory, setIsLoadingHistory] = useState(false);

    // Payment Modal State
    const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
    const [paymentRequest, setPaymentRequest] = useState<InspectionRequest | null>(null);
    const [paymentMethod, setPaymentMethod] = useState<PaymentType | ''>('');
    const [paymentError, setPaymentError] = useState<string | null>(null);
    const [splitCashAmount, setSplitCashAmount] = useState<number>(0);
    const [splitCardAmount, setSplitCardAmount] = useState<number>(0);
    const [sendWhatsAppStartNotify, setSendWhatsAppStartNotify] = useState<boolean>(true);
    const [editableClientName, setEditableClientName] = useState<string>('');
    const [editableClientPhone, setEditableClientPhone] = useState<string>('');
    const [selectedPaymentClientId, setSelectedPaymentClientId] = useState<string | null>(null);
    const [editablePrice, setEditablePrice] = useState<number>(0);
    const [isSubmittingPayment, setIsSubmittingPayment] = useState<boolean>(false);

    const [matchedDbClient, setMatchedDbClient] = useState<Client | null>(null);
    const [isSearchingClient, setIsSearchingClient] = useState<boolean>(false);

    const searchDbForClient = useCallback(async (rawPhone: string) => {
        const digits = (rawPhone || '').replace(/\D/g, '');
        if (digits.length < 8) {
            setMatchedDbClient(null);
            setIsSearchingClient(false);
            return null;
        }

        const searchPart = digits.slice(-8);
        setIsSearchingClient(true);

        try {
            const { data } = await supabase
                .from('clients')
                .select('*')
                .not('is_system_default', 'is', true)
                .or(`phone.ilike.%${searchPart}%,phone.ilike.%${digits}%`)
                .limit(5);

            if (data && data.length > 0) {
                const bestMatch = data.find((c: Client) => {
                    const cDigits = (c.phone || '').replace(/\D/g, '');
                    return cDigits.endsWith(searchPart) || cDigits === digits;
                }) || data[0];

                if (bestMatch) {
                    setMatchedDbClient(bestMatch);
                    setSelectedPaymentClientId(bestMatch.id);
                    setEditableClientName(prev => {
                        if (!prev || prev.trim() === '' || prev.trim() === 'عميل' || prev.trim() === 'عميل عام') {
                            return bestMatch.name;
                        }
                        return prev;
                    });
                    setIsSearchingClient(false);
                    return bestMatch;
                }
            }
            setMatchedDbClient(null);
        } catch (err) {
            console.error('Error searching client by phone:', err);
        } finally {
            setIsSearchingClient(false);
        }
        return null;
    }, [supabase]);

    useEffect(() => {
        if (!isPaymentModalOpen) return;
        const digits = editableClientPhone.replace(/\D/g, '');
        if (digits.length >= 8) {
            const searchPart = digits.slice(-8);
            const localMatch = clients.find(c => !c.is_system_default && c.phone && c.phone.replace(/\D/g, '').endsWith(searchPart));
            if (localMatch) {
                setMatchedDbClient(localMatch);
                setSelectedPaymentClientId(localMatch.id);
                setEditableClientName(prev => {
                    if (!prev || prev.trim() === '' || prev.trim() === 'عميل' || prev.trim() === 'عميل عام') {
                        return localMatch.name;
                    }
                    return prev;
                });
            }

            const timer = setTimeout(() => {
                searchDbForClient(editableClientPhone);
            }, 300);
            return () => clearTimeout(timer);
        } else {
            setMatchedDbClient(null);
            setSelectedPaymentClientId(null);
        }
    }, [editableClientPhone, isPaymentModalOpen, clients, searchDbForClient]);

    const activeMatchedClient = useMemo(() => {
        if (matchedDbClient) return matchedDbClient;
        const digits = (editableClientPhone || '').replace(/\D/g, '');
        if (digits.length < 8) return null;
        const searchPart = digits.slice(-8);
        return clients.find(c => !c.is_system_default && c.phone && c.phone.replace(/\D/g, '').endsWith(searchPart)) || null;
    }, [matchedDbClient, editableClientPhone, clients]);

    const [isReservationsAccordionOpen, setIsReservationsAccordionOpen] = useState(false);
    const [reservationMiniSearchTerm, setReservationMiniSearchTerm] = useState('');
    const [reservationMiniFilter, setReservationMiniFilter] = useState<'today' | 'yesterday' | 'all'>('today');
    const [reservationSearchResults, setReservationSearchResults] = useState<Reservation[] | null>(null);
    const [isSearchingReservations, setIsSearchingReservations] = useState(false);
    const [selectedNote, setSelectedNote] = useState<string | null>(null);
    const [prefilledReservation, setPrefilledReservation] = useState<Reservation | null>(null);

    const [isProcessingModalOpen, setIsProcessingModalOpen] = useState(false);
    const [isExportModalOpen, setIsExportModalOpen] = useState(false);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [isActionsMenuOpen, setIsActionsMenuOpen] = useState(false);

    const actionsMenuRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (actionsMenuRef.current && !actionsMenuRef.current.contains(event.target as Node)) {
                setIsActionsMenuOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Fixed: Added 'border' class to ensure borders are visible
    const searchInputClasses = "block w-full p-3 pl-10 border border-slate-300 dark:border-slate-600 rounded-lg shadow-sm focus:ring-2 focus:ring-blue-500 bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-200 transition-colors duration-200";
    const formInputClasses = searchInputClasses;

    const isLoadingData = isFetchingDateRange || isRefreshing;

    useEffect(() => {
        let timerId: number;
        if (isLoadingData) {
            setShowStats(false);
        } else {
            // After loading finishes (initial or refresh), wait briefly to show stats (fractions of a second)
            timerId = window.setTimeout(() => {
                setShowStats(true);
            }, 100);
        }
        // Cleanup timer on unmount or if loading state changes again
        return () => window.clearTimeout(timerId);
    }, [isLoadingData]);

    // --- INITIALIZATION EFFECT ---
    useEffect(() => {
        if (isFirstMount.current) {
            const enteredFromSearch = window.sessionStorage.getItem('entered_from_request_number_search');
            if (enteredFromSearch === 'true') {
                window.sessionStorage.removeItem('entered_from_request_number_search');
                if (clearSearchedRequests) {
                    clearSearchedRequests();
                }
                if (setSearchQuery) {
                    setSearchQuery('');
                }
                setRequestNumberQuery('');
                setComprehensiveQuery('');
                setDateFilter('today');
            } else {
                // Clearing searched requests explicitly to fulfill the strict reset requirement 
                // when returning to the Requests page from forms/reports.
                if (clearSearchedRequests) {
                    clearSearchedRequests();
                }
                if (setSearchQuery) {
                    setSearchQuery('');
                }
            }
            isFirstMount.current = false;
        }

        if (initialRequestModalState === 'new') {
            if (can('create_requests')) {
                setIsModalOpen(true);
            }
            setInitialRequestModalState(null);
        }
    }, [initialRequestModalState, setInitialRequestModalState, can, clearSearchedRequests, setSearchQuery, setDateFilter]);

    const handleProcessing = () => {
        setIsModalOpen(false);
        setIsProcessingModalOpen(true);
    };

    // Smart search for reservations in accordion
    useEffect(() => {
        if (!reservationMiniSearchTerm.trim()) {
            setReservationSearchResults(null);
            return;
        }

        const delayDebounceFn = setTimeout(async () => {
            setIsSearchingReservations(true);
            try {
                const results = await searchReservations(reservationMiniSearchTerm);
                setReservationSearchResults(results);
            } catch (error) {
                console.error("Search error:", error);
            } finally {
                setIsSearchingReservations(false);
            }
        }, 500);

        return () => clearTimeout(delayDebounceFn);
    }, [reservationMiniSearchTerm, searchReservations]);

    const filteredMiniReservations = useMemo(() => {
        const source = reservationSearchResults !== null ? reservationSearchResults : reservations;
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const yesterday = today - 86400000;

        return source.filter(res => {
            if (reservationSearchResults !== null) return true; // Already filtered by DB search

            // Filter by status (only 'new' or 'confirmed'?)
            if (res.status === 'converted' || res.status === 'cancelled') return false;

            // Filter by date
            const resDate = new Date(res.created_at).getTime();
            if (reservationMiniFilter === 'today') {
                if (resDate < today) return false;
            } else if (reservationMiniFilter === 'yesterday') {
                if (resDate < yesterday || resDate >= today) return false;
            }

            return true;
        });
    }, [reservations, reservationMiniFilter, reservationSearchResults]);

    const todayNewReservationsCount = useMemo(() => {
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        return reservations.filter(r => r.status === 'new' && new Date(r.created_at).getTime() >= today).length;
    }, [reservations]);

    // Ensure car models are loaded for reservations to show English names
    useEffect(() => {
        const makeIds = new Set(reservations.map(r => r.car_make_id).filter(Boolean) as string[]);
        makeIds.forEach(id => fetchCarModelsByMake(id));
    }, [reservations, fetchCarModelsByMake]);

    const handleConvertReservation = (res: Reservation) => {
        setPrefilledReservation(res);
        setIsModalOpen(true);
    };

    const handleSuccess = (newRequest?: InspectionRequest) => {
        setIsProcessingModalOpen(false);
        if (prefilledReservation) {
            updateReservationStatus(prefilledReservation.id, 'converted');
            setPrefilledReservation(null);
        }

        // Event-Based Reset: If a new request is created, force reset to today so it appears in the table immediately
        if (dateFilter !== 'today') {
            setDateFilter('today');
            setPaymentFilter('الكل');
            addNotification({ 
                title: 'تنبيه الفلتر', 
                message: 'تمت العودة لتاريخ اليوم لمشاهدة الطلب الجديد.', 
                type: 'info' 
            });
        }
    };

    const getBusinessDateStr = useCallback((date: string | Date) => {
        const d = new Date(date);
        if (d.getHours() < 4) d.setDate(d.getDate() - 1);
        return d.toLocaleDateString('en-CA');
    }, []);

    // --- REAL-TIME SYNC FOR FILTERED DATA ---
    useEffect(() => {
        if (!serverFetchedData) return;
        
        let hasChanges = false;
        let newData = [...serverFetchedData];
        
        // Calculate shift start timestamp for 'today' (4 AM shift start)
        const now = new Date();
        const shiftStart = new Date(now);
        if (shiftStart.getHours() < 4) shiftStart.setDate(shiftStart.getDate() - 1);
        shiftStart.setHours(4, 0, 0, 0);

        // 1. Update Existing items with latest authoritative data from Context requests
        newData = newData.map(localItem => {
            const freshItem = requests.find(r => r.id === localItem.id);
            if (freshItem) {
                const statusChanged = freshItem.status && freshItem.status !== localItem.status;
                const priceChanged = freshItem.price !== undefined && freshItem.price !== localItem.price;
                const paymentChanged = freshItem.payment_type && freshItem.payment_type !== localItem.payment_type;
                const employeeChanged = freshItem.employee_id !== undefined && freshItem.employee_id !== localItem.employee_id;
                const brokerChanged = JSON.stringify(freshItem.broker) !== JSON.stringify(localItem.broker);
                const updatedTimeChanged = freshItem.updated_at && freshItem.updated_at !== localItem.updated_at;

                if (statusChanged || priceChanged || paymentChanged || employeeChanged || brokerChanged || updatedTimeChanged) {
                    hasChanges = true;
                    return { ...localItem, ...freshItem };
                }
            }
            return localItem;
        });

        // 2. Insert New items (When 'today' or 'all' filter is active)
        if (dateFilter === 'today' || dateFilter === 'all') {
            requests.forEach(req => {
                const reqTime = new Date(req.created_at).getTime();
                const isCurrentShift = dateFilter === 'today' ? reqTime >= shiftStart.getTime() : true;
                if (isCurrentShift && !newData.some(r => r.id === req.id)) {
                    newData.unshift(req);
                    hasChanges = true;
                }
            });
        }

        if (hasChanges) {
            newData.sort((a, b) => {
                const aIsComplete = a.status === RequestStatus.COMPLETE;
                const bIsComplete = b.status === RequestStatus.COMPLETE;
                
                if (!disableAutoSortRequests) {
                    if (aIsComplete && !bIsComplete) return 1;
                    if (!aIsComplete && bIsComplete) return -1;
                }

                const dateA = new Date(a.created_at);
                const dateB = new Date(b.created_at);
                if (dateA.getHours() < 4) dateA.setHours(dateA.getHours() + 24);
                if (dateB.getHours() < 4) dateB.setHours(dateB.getHours() + 24);
                return dateB.getTime() - dateA.getTime();
            });
            moduleCachedServerData = newData;
            setServerFetchedData(newData);
        }

    }, [requests, dateFilter, disableAutoSortRequests]); 

    // --- Listen for Remote Deletion Events ---
    useEffect(() => {
        if (lastRemoteDeleteId) {
            if (serverFetchedData) {
                setServerFetchedData(prev => {
                    const updated = prev ? prev.filter(r => r.id !== lastRemoteDeleteId) : null;
                    moduleCachedServerData = updated;
                    return updated;
                });
            }
            setCarSearchResults(prev => prev ? prev.filter(r => r.id !== lastRemoteDeleteId) : null);
        }
    }, [lastRemoteDeleteId]);

    const clientsRef = useRef(clients);
    useEffect(() => { clientsRef.current = clients; }, [clients]);
    const carsRef = useRef(cars);
    useEffect(() => { carsRef.current = cars; }, [cars]);
    const requestsRef = useRef(requests);
    useEffect(() => { requestsRef.current = requests; }, [requests]);
    const serverFetchedDataRef = useRef(serverFetchedData);
    useEffect(() => { serverFetchedDataRef.current = serverFetchedData; }, [serverFetchedData]);

    // --- DIRECT REALTIME SYNC FOR serverFetchedData FROM CENTRAL APP CONTEXT ---
    // Instead of opening a redundant separate Realtime channel that duplicates subscriptions
    // and multiplies Egress bandwidth, we listen directly to the central AppContext events.
    useEffect(() => {
        if (!lastUpdatedRequest) return;
        if (lastUpdatedRequest.client_id || lastUpdatedRequest.car_id) {
            const existingReq =
                serverFetchedDataRef.current?.find(r => r.id === lastUpdatedRequest.id) ||
                requestsRef.current.find(r => r.id === lastUpdatedRequest.id);
            const clientMissing = Boolean(
                lastUpdatedRequest.client_id &&
                !clientsRef.current.some(c => c.id === lastUpdatedRequest.client_id)
            );
            const carMissing = Boolean(
                lastUpdatedRequest.car_id &&
                !carsRef.current.some(c => c.id === lastUpdatedRequest.car_id)
            );
            const linkChanged = Boolean(
                existingReq && (
                    (lastUpdatedRequest.client_id && existingReq.client_id !== lastUpdatedRequest.client_id) ||
                    (lastUpdatedRequest.car_id && existingReq.car_id !== lastUpdatedRequest.car_id)
                )
            );

            if (clientMissing || carMissing || linkChanged) {
                refreshEntitiesForRequests([lastUpdatedRequest]);
            }
        }
        setServerFetchedData(prev => {
            if (!prev) return null;
            const exists = prev.some(r => r.id === lastUpdatedRequest.id);
            if (exists) {
                const updatedList = prev.map(r => r.id === lastUpdatedRequest.id ? { ...r, ...lastUpdatedRequest } : r);
                moduleCachedServerData = updatedList;
                return updatedList;
            }

            // Only add if it matches the current active date filter
            let shouldAdd = false;
            if (dateFilter === 'today') {
                const { shiftStartIso, shiftEndIso } = getCurrentShiftRange();
                shouldAdd = lastUpdatedRequest.created_at >= shiftStartIso && lastUpdatedRequest.created_at < shiftEndIso;
            } else if (dateFilter === 'all') {
                shouldAdd = true;
            }

            if (shouldAdd) {
                const updatedList = [lastUpdatedRequest, ...prev];
                moduleCachedServerData = updatedList;
                return updatedList;
            }

            return prev;
        });
    }, [lastUpdatedRequest, refreshEntitiesForRequests, dateFilter]);

    useEffect(() => {
        if (!incomingRequest) return;
        if (incomingRequest.client_id || incomingRequest.car_id) {
            ensureEntitiesLoaded([incomingRequest]);
        }
        setServerFetchedData(prev => {
            if (!prev) return null;
            if (prev.some(r => r.id === incomingRequest.id)) return prev;

            let shouldAdd = false;
            if (dateFilter === 'today') {
                const { shiftStartIso, shiftEndIso } = getCurrentShiftRange();
                shouldAdd = incomingRequest.created_at >= shiftStartIso && incomingRequest.created_at < shiftEndIso;
            } else if (dateFilter === 'all') {
                shouldAdd = true;
            }

            if (shouldAdd) {
                const updatedList = [incomingRequest, ...prev];
                moduleCachedServerData = updatedList;
                return updatedList;
            }

            return prev;
        });
    }, [incomingRequest, ensureEntitiesLoaded, dateFilter]);

    useEffect(() => {
        if (!lastUpdatedClient) return;
        setClients(prev => {
            const exists = prev.some(c => c.id === lastUpdatedClient.id);
            if (exists) return prev.map(c => c.id === lastUpdatedClient.id ? { ...c, ...lastUpdatedClient } : c);
            return [lastUpdatedClient, ...prev];
        });
    }, [lastUpdatedClient, setClients]);

    useEffect(() => {
        if (!lastUpdatedCar) return;
        setCars(prev => {
            const exists = prev.some(c => c.id === lastUpdatedCar.id);
            if (exists) return prev.map(c => c.id === lastUpdatedCar.id ? { ...c, ...lastUpdatedCar } : c);
            return [lastUpdatedCar, ...prev];
        });
    }, [lastUpdatedCar, setCars]);

    // --- DATABASE TOTAL COUNT FETCHING ---
    useEffect(() => {
        const fetchCount = async () => {
            setDbTotalCount(null); // Force loading state for stats when filters change
            let startBound: string | undefined;
            let endBound: string | undefined;

            if (dateFilter !== 'all') {
                const now = new Date();
                const hour = now.getHours();

                let dStart = new Date(now);
                if (hour < 4) dStart.setDate(dStart.getDate() - 1);
                dStart.setHours(4, 0, 0, 0);

                let dEnd = new Date(dStart);
                dEnd.setDate(dEnd.getDate() + 1);
                dEnd.setMilliseconds(-1);

                if (dateFilter === 'today') {
                    // dStart and dEnd are already set to current business shift
                } else if (dateFilter === 'yesterday') {
                    dStart.setDate(dStart.getDate() - 1);
                    dEnd.setDate(dEnd.getDate() - 1);
                } else if (dateFilter === 'month') {
                    dStart = new Date(now.getFullYear(), now.getMonth(), 1);
                    dStart.setHours(0, 0, 0, 0);
                    dEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
                } else if (dateFilter === 'range' && rangeStartDate && rangeEndDate) {
                    dStart = new Date(rangeStartDate);
                    dStart.setHours(0, 0, 0, 0);
                    dEnd = new Date(rangeEndDate);
                    dEnd.setHours(23, 59, 59, 999);
                } else if (dateFilter === 'range') {
                    return; // Wait for range to be applied
                }
                startBound = dStart.toISOString();
                endBound = dEnd.toISOString();
            }

            const pType = paymentFilter === 'الكل' ? undefined : paymentFilter;
            const count = await fetchRequestsCount(startBound, endBound, pType);
            setDbTotalCount(count);
        };

        fetchCount();
    }, [dateFilter, rangeStartDate, rangeEndDate, paymentFilter, fetchRequestsCount, requests.length]);

    const [isSearching, setIsSearching] = useState(false);

    const clearCarSearch = useCallback(() => {
        carSearchSeqRef.current += 1;
        setCarSearchMake(null);
        setCarSearchModel(null);
        setCarSearchYear(null);
        setCarSearchStartDate('');
        setCarSearchEndDate('');
        setAppliedCarSearch(null);
        setCarSearchResults(null);
        setCarSearchHasMore(false);
        setIsCarSearching(false);
        setIsLoadingMoreCarSearch(false);
    }, []);

    const clearFilters = useCallback(() => {
        if (searchDebounceRef.current) {
            window.clearTimeout(searchDebounceRef.current);
        }
        setIsSearching(false);
        setRequestNumberQuery('');
        setComprehensiveQuery('');
        setSearchQuery('');
        clearCarSearch();
        setIsCarSearchPanelOpen(false);
        setStatusFilter('الكل');
        setEmployeeFilter('الكل');
        setPaymentFilter('الكل');
        setRangeStartDate('');
        setRangeEndDate('');
        setDateFilter('today'); 
        clearSearchedRequests();

        // Clear search from URL
        const params = new URLSearchParams(window.location.search);
        let changed = false;
        if (params.has('search')) {
            params.delete('search');
            changed = true;
        }
        if (params.has('order_id')) {
            params.delete('order_id');
            changed = true;
        }
        if (changed) {
            const newUrl = `${window.location.pathname}${params.toString() ? '?' + params.toString() : ''}`;
            window.history.replaceState(window.history.state, '', newUrl);
        }
    }, [setRequestNumberQuery, setComprehensiveQuery, setSearchQuery, clearCarSearch, setStatusFilter, setEmployeeFilter, setPaymentFilter, setRangeStartDate, setRangeEndDate, setDateFilter, clearSearchedRequests]);

    const hasScrolledRef = useRef<string | null>(null);

    // Auto-scroll to selected request if it exists
    useEffect(() => {
        if (selectedRequestId && page === 'requests' && hasScrolledRef.current !== selectedRequestId) {
            // Wait for the table to render and data to be ready
            const timer = setTimeout(() => {
                const element = document.getElementById(`request-row-${selectedRequestId}`);
                if (element) {
                    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    triggerHighlight(selectedRequestId);
                    
                    // Mark as scrolled so it doesn't snap back repeatedly
                    hasScrolledRef.current = selectedRequestId;
                    
                    // Also clear after a delay to be safe and clean the state
                    setTimeout(() => {
                        setSelectedRequestId(null);
                        hasScrolledRef.current = null;
                    }, 5000);
                }
            }, 800); 
            return () => clearTimeout(timer);
        }
    }, [selectedRequestId, triggerHighlight, setSelectedRequestId, page]);

    const isJustReturned = useRef(true);

    // --- Sticky Filter Trap (Auto-Reset Logic) ---
    useEffect(() => {
        // 1. Reset on Return: Only on first render of this component session
        if (isJustReturned.current) {
            isJustReturned.current = false;
            return;
        }

        if (dateFilter === 'today' || isSearchActive) return;

        let inactivityTimer: number;

        const handleActivity = () => {
            window.clearTimeout(inactivityTimer);
            inactivityTimer = window.setTimeout(() => {
                setDateFilter('today');
                setPaymentFilter('الكل');
                addNotification({ 
                    title: 'تصفير تلقائي', 
                    message: 'تمت العودة لطلبات اليوم بسبب الخمول لضمان استقبال العمل الجديد.', 
                    type: 'info' 
                });
            }, 3 * 60 * 1000); // 3 minutes of inactivity
        };

        const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll'];
        
        events.forEach(event => document.addEventListener(event, handleActivity));
        handleActivity(); // Start timer immediately

        return () => {
            window.clearTimeout(inactivityTimer);
            events.forEach(event => document.removeEventListener(event, handleActivity));
        };
    }, [dateFilter, isSearchActive, setDateFilter, setPaymentFilter, addNotification]);


    // --- SEARCH EXECUTION ---
    const executeSearch = useCallback((orderIdTerm?: string, generalTerm?: string) => {
        if (searchDebounceRef.current) {
            window.clearTimeout(searchDebounceRef.current);
        }

        const params = new URLSearchParams(window.location.search);
        
        // Use provided terms or fall back to current state
        const finalOrderId = orderIdTerm !== undefined ? orderIdTerm.trim() : requestNumberQuery.trim();
        const finalGeneral = generalTerm !== undefined ? generalTerm.trim() : comprehensiveQuery.trim();

        // Sync to URL
        if (finalOrderId) {
            params.set('order_id', finalOrderId);
        } else {
            params.delete('order_id');
        }

        if (finalGeneral) {
            params.set('search', finalGeneral);
        } else {
            params.delete('search');
        }

        const newUrl = `${window.location.pathname}${params.toString() ? '?' + params.toString() : ''}`;
        window.history.replaceState(window.history.state, '', newUrl);

        if (!finalOrderId && !finalGeneral) {
            // If both search fields are empty, reset all filters to default
            clearFilters();
            setIsSearching(false);
            return;
        }

        setIsSearching(true);
        searchDebounceRef.current = window.setTimeout(async () => {
            // Priority: If Order ID is present, search by it (exact)
            if (finalOrderId) {
                await searchRequestByNumber(finalOrderId, true);
            } else if (finalGeneral) {
                await searchRequestByNumber(finalGeneral, false);
            }
            setIsSearching(false);
        }, 400);
    }, [requestNumberQuery, comprehensiveQuery, searchRequestByNumber, clearSearchedRequests, clearFilters]);

    // Execute dedicated car specs + optional date range search ONLY when user clicks "بدء البحث"
    const handleSubmitCarSearch = useCallback(async () => {
        if (!carSearchMake && !carSearchModel && !carSearchYear && !carSearchStartDate && !carSearchEndDate) {
            return;
        }

        const currentSeq = ++carSearchSeqRef.current;
        const criteria = {
            make: carSearchMake,
            model: carSearchModel,
            year: carSearchYear,
            startDate: carSearchStartDate,
            endDate: carSearchEndDate,
        };

        setAppliedCarSearch(criteria);
        setIsCarSearching(true);
        setIsLoadingMoreCarSearch(false);

        // Ensure text search does not overlap
        setRequestNumberQuery('');
        setComprehensiveQuery('');
        setSearchQuery('');
        clearSearchedRequests();
        if (paymentFilter !== 'الكل') {
            setPaymentFilter('الكل');
        }

        try {
            const { data, hasMore } = await searchRequestsByCarSpecs({
                makeId: criteria.make?.id,
                modelId: criteria.model?.id,
                year: criteria.year,
                startDate: criteria.startDate || null,
                endDate: criteria.endDate || null,
                offset: 0,
                limit: 50,
            });
            if (carSearchSeqRef.current !== currentSeq) return;
            setCarSearchResults(data);
            setCarSearchHasMore(hasMore);
        } catch (error) {
            console.error('Car specs search error:', error);
            if (carSearchSeqRef.current !== currentSeq) return;
            setCarSearchResults([]);
            setCarSearchHasMore(false);
        } finally {
            if (carSearchSeqRef.current === currentSeq) {
                setIsCarSearching(false);
            }
        }
    }, [carSearchMake, carSearchModel, carSearchYear, carSearchStartDate, carSearchEndDate, searchRequestsByCarSpecs, clearSearchedRequests, setSearchQuery, paymentFilter, setPaymentFilter]);

    const handleLoadMoreCarSearch = useCallback(async () => {
        if (!appliedCarSearch || isLoadingMoreCarSearch || !carSearchHasMore || !carSearchResults) return;

        const currentSeq = carSearchSeqRef.current;
        setIsLoadingMoreCarSearch(true);
        try {
            const { data, hasMore } = await searchRequestsByCarSpecs({
                makeId: appliedCarSearch.make?.id,
                modelId: appliedCarSearch.model?.id,
                year: appliedCarSearch.year,
                startDate: appliedCarSearch.startDate || null,
                endDate: appliedCarSearch.endDate || null,
                offset: carSearchResults.length,
                limit: 50,
            });
            if (carSearchSeqRef.current !== currentSeq) return;

            setCarSearchResults(prev => {
                const existing = prev || [];
                const existingIds = new Set(existing.map(r => r.id));
                const nextItems = data.filter(r => !existingIds.has(r.id));
                return [...existing, ...nextItems];
            });
            setCarSearchHasMore(hasMore);
        } catch (error) {
            console.error('Load more car search error:', error);
        } finally {
            if (carSearchSeqRef.current === currentSeq) {
                setIsLoadingMoreCarSearch(false);
            }
        }
    }, [appliedCarSearch, isLoadingMoreCarSearch, carSearchHasMore, carSearchResults, searchRequestsByCarSpecs]);

    const handleRequestNumberQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const term = e.target.value.replace(/\D/g, '');
        setRequestNumberQuery(term);
        if (term) {
            setComprehensiveQuery('');
            if (isCarSearchActive) clearCarSearch();
        }
        executeSearch(term, term ? '' : undefined);
    };

    const handleComprehensiveQueryChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const term = e.target.value;
        setComprehensiveQuery(term);
        if (term) {
            setRequestNumberQuery('');
            if (isCarSearchActive) clearCarSearch();
        }
        executeSearch(term ? '' : undefined, term);
    };

    const searchInitialized = useRef(false);

    // Initialize search from URL params
    useEffect(() => {
        if (searchInitialized.current) return;

        const params = new URLSearchParams(window.location.search);
        const orderIdParam = params.get('order_id');
        const searchParam = params.get('search');
        
        let shouldSearch = false;

        if (orderIdParam) {
            setRequestNumberQuery(orderIdParam);
            shouldSearch = true;
        }
        
        if (searchParam) {
            setComprehensiveQuery(searchParam);
            shouldSearch = true;
        }

        if (shouldSearch) {
            setDateFilter('all');
            executeSearch(orderIdParam || undefined, searchParam || undefined);
            searchInitialized.current = true;
        }
    }, [executeSearch, setRequestNumberQuery, setComprehensiveQuery, setDateFilter]);

    // --- SERVER SIDE DATE FETCHING LOGIC ---
    const executeDateFetch = useCallback(async (start: string, end: string, paymentType?: PaymentType, isSilent = false) => {
        if (!isSilent) {
            // Prevent clearing data if it was just successfully restored from module cache
            if (
                serverFetchedData !== null && 
                moduleCachedDateFilter === dateFilter && 
                moduleCachedPaymentFilter === paymentFilter
            ) {
                // Do not clear, just optionally show mini-loader (isFetchingDateRange handles this without clearing UI)
                setIsFetchingDateRange(true);
            } else {
                setIsFetchingDateRange(true);
                setServerFetchedData(null);
            }
        }
        setSearchQuery('');
        clearSearchedRequests();
        setRequestNumberQuery('');
        setComprehensiveQuery('');

        try {
            const data = await fetchRequestsByDateRange(start, end, paymentType);
            moduleCachedServerData = data;
            setServerFetchedData(data);
        } catch (error) {
            console.error("Date fetch failed", error);
            addNotification({ title: 'خطأ', message: 'فشل جلب البيانات.', type: 'error' });
        } finally {
            setIsFetchingDateRange(false);
        }
    }, [fetchRequestsByDateRange, clearSearchedRequests, setSearchQuery, addNotification]);

    const lastDateFilter = useRef(dateFilter);

    // --- VISIBILITY & FOCUS RECOVERY ---
    useEffect(() => {
        // Removed visibility fetch logic to save on API usage. 
        // Reconnection is now handled globally in AppContext.
        return () => {};
    }, []);

    // Smart Back Logic: Scroll to and highlight the selected request when returning to the page
    useEffect(() => {
        // 1. Check if we should reset filters (Direct Navigation from Sidebar or Return from completion)
        const resetFilters = window.sessionStorage.getItem('resetRequestsFilters');
        const skipScroll = window.sessionStorage.getItem('skipScrollRestoration');

        if (resetFilters === 'true') {
            window.sessionStorage.removeItem('resetRequestsFilters');
            window.sessionStorage.removeItem('skipScrollRestoration');
            
            // Bypass full spinner by ensuring the next effect doesn't think it's a new date change if they were on a different date filter
            lastDateFilter.current = 'today';
            
            // Critical clear: ensure we start fresh on 'Today'
            clearFilters();
            return;
        }

        if (skipScroll === 'true') {
            window.sessionStorage.removeItem('skipScrollRestoration');
            
            // Logic: If on a special filter (not today/yesterday) or searching, preserve everything for Smart Back
            const isSpecialFilter = dateFilter !== 'today' && dateFilter !== 'yesterday';
            const isSearchActive = requestNumberQuery.trim().length > 0 || comprehensiveQuery.trim().length > 0;

            if (isSpecialFilter || isSearchActive) {
                // Keep the filter and the selectedRequestId as is.
                // The auto-scroll effect (line 445) will detect selectedRequestId and scroll once data renders.
                return;
            }

            // Otherwise, for standard Today/Yesterday, we can reset to top for a clean UI
            lastDateFilter.current = 'today';
            clearFilters();
            setSelectedRequestId(null);
            
            // Ensure scroll to top happens after UI settles
            setTimeout(() => {
                const mainContent = document.querySelector('main');
                if (mainContent) {
                    mainContent.scrollTo({ top: 0, behavior: 'smooth' });
                }
                window.scrollTo({ top: 0, behavior: 'smooth' });
            }, 100);
            
            return;
        }
    }, [clearFilters, setSelectedRequestId, page, dateFilter, requestNumberQuery, comprehensiveQuery]);

    useEffect(() => {
        const isDateChanged = lastDateFilter.current !== dateFilter;
        lastDateFilter.current = dateFilter;

        // Shift calculation logic for 4 AM start of business day
        const now = new Date();
        const hour = now.getHours();
        
        let start = new Date(now);
        if (hour < 4) start.setDate(start.getDate() - 1);
        start.setHours(4, 0, 0, 0);
        
        let end = new Date(start);
        end.setDate(end.getDate() + 1);
        end.setMilliseconds(-1);

        // Case: No date filter AND no payment filter -> use local paginated data
        if (dateFilter === 'all' && paymentFilter === 'الكل') {
            setServerFetchedData(null); 
            setIsFetchingDateRange(false);
            return;
        }

        // Case: Custom range is handled by handleApplyCustomRange
        if (dateFilter === 'range') {
            setIsFetchingDateRange(false);
            return;
        }

        if (dateFilter === 'all' && paymentFilter !== 'الكل') {
            // Fetch ALL history for this payment type
            start = new Date('2000-01-01');
            end = new Date();
            end.setFullYear(end.getFullYear() + 1); // Way into the future
        } else if (dateFilter === 'today') {
            // Current shift bounds are already set above
        } else if (dateFilter === 'yesterday') {
            start.setDate(start.getDate() - 1);
            end.setDate(end.getDate() - 1);
        } else if (dateFilter === 'month') {
            start = new Date(now.getFullYear(), now.getMonth(), 1);
            start.setHours(0, 0, 0, 0);
            end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        }

        const pType = paymentFilter === 'الكل' ? undefined : paymentFilter;
        executeDateFetch(start.toISOString(), end.toISOString(), pType, !isDateChanged);

    }, [dateFilter, paymentFilter]); // eslint-disable-next-line react-hooks/exhaustive-deps

    const handleApplyCustomRange = () => {
        if (!rangeStartDate || !rangeEndDate) return;
        const start = new Date(rangeStartDate);
        start.setHours(0, 0, 0, 0);
        const end = new Date(rangeEndDate);
        end.setHours(23, 59, 59, 999);
        setPaymentFilter('الكل');
        executeDateFetch(start.toISOString(), end.toISOString(), undefined);
    };

    const handleOpenUpdateModal = (request: InspectionRequest) => {
        setRequestToUpdate(request);
        setIsUpdateModalOpen(true);
    };

    const handleRowClick = (requestId: string) => {
        if (requestNumberQuery.trim().length > 0) {
            window.sessionStorage.setItem('entered_from_request_number_search', 'true');
        } else {
            window.sessionStorage.removeItem('entered_from_request_number_search');
        }
        setSelectedRequestId(requestId);
        setPage('fill-request');
    };

    const handleOpenHistoryModal = async (event: React.MouseEvent, carId: string, carName: string) => {
        event.stopPropagation();
        setHistoryModalCar({ carId, carName });
        setIsLoadingHistory(true);
        try {
            const history = await fetchRequestsByCarId(carId);
            setCarHistoryRequests(history);
        } catch (error) {
            addNotification({ title: 'خطأ', message: 'فشل تحميل سجل السيارة.', type: 'error' });
        } finally {
            setIsLoadingHistory(false);
        }
    };

    const handleScanSuccess = async (decodedText: string) => {
        console.log("Scanner Success RAW:", decodedText);
        const trimmedText = decodedText.trim();
        let requestNumber: number | null = null;
        let isDraftCode = false;

        if (trimmedText.startsWith('AERO-DRAFT-')) {
            isDraftCode = true;
            requestNumber = parseInt(trimmedText.replace('AERO-DRAFT-', ''), 10);
        } else {
            try {
                const url = new URL(trimmedText);
                const pathParts = url.pathname.split('/');
                const numberPart = pathParts.pop();
                if (numberPart && /^\d+$/.test(numberPart)) {
                    requestNumber = parseInt(numberPart, 10);
                }
            } catch (e) {
                if (trimmedText.startsWith('AERO-REPORT-')) {
                    requestNumber = parseInt(trimmedText.replace('AERO-REPORT-', ''), 10);
                } else if (/^\d+$/.test(trimmedText)) {
                    requestNumber = parseInt(trimmedText, 10);
                }
            }
        }

        console.log("Parsed Request Number:", requestNumber, "isDraft:", isDraftCode);

        if (!requestNumber || isNaN(requestNumber)) {
            addNotification({ title: 'خطأ', message: 'رمز QR غير صالح أو لا يمكن قراءته.', type: 'error' });
            setIsScannerOpen(false);
            return;
        }

        setIsScannerOpen(false);
        const request = await fetchRequestByRequestNumber(requestNumber);

        if (!request) {
            addNotification({ title: 'غير موجود', message: `لم يتم العثور على الطلب رقم ${requestNumber} في النظام.`, type: 'warning' });
            return;
        }

        setSelectedRequestId(request.id);

        if (isDraftCode) {
            if (request.status === RequestStatus.COMPLETE) {
                setPage('print-report');
            } else {
                setPage('fill-request');
            }
        } else {
            if (request.status === RequestStatus.COMPLETE) {
                setPage('print-report');
            } else {
                setPage('fill-request');
            }
        }
    };


    const handleProcessPaymentClick = async (request: InspectionRequest) => {
        setPaymentRequest(request);
        setPaymentMethod('');
        setPaymentError(null);
        setMatchedDbClient(null);

        const rawPending = (request as any)?._rawPending;
        let cName = rawPending?.client_name || (request as any)?.client_name || '';
        let cPhone = rawPending?.client_phone || (request as any)?.client_phone || '';

        if (!cPhone && request.client_id) {
            const client = clients.find(c => c.id === request.client_id);
            cName = client?.name || cName;
            cPhone = client?.phone || '';
        }

        setEditableClientName(cName);
        setEditableClientPhone(cPhone);
        setEditablePrice(request.price || 0);
        setSplitCashAmount(0);
        setSplitCardAmount(request.price || 0);
        setIsPaymentModalOpen(true);

        // Perform silent immediate search in DB and local
        const digits = (cPhone || '').replace(/\D/g, '');
        if (digits.length >= 8) {
            const searchPart = digits.slice(-8);
            const localMatch = clients.find(c => !c.is_system_default && c.phone && c.phone.replace(/\D/g, '').endsWith(searchPart));
            if (localMatch) {
                setMatchedDbClient(localMatch);
                setSelectedPaymentClientId(localMatch.id);
                if (localMatch.name) {
                    setEditableClientName(localMatch.name);
                }
            }
            
            searchDbForClient(cPhone).then(remoteMatch => {
                if (remoteMatch) {
                    setMatchedDbClient(remoteMatch);
                    setSelectedPaymentClientId(remoteMatch.id);
                    if (remoteMatch.name) {
                        setEditableClientName(remoteMatch.name);
                    }
                }
            });
        } else if (request.client_id) {
            try {
                const { data: dbClient } = await supabase.from('clients').select('*').eq('id', request.client_id).single();
                if (dbClient && !dbClient.is_system_default) {
                    setMatchedDbClient(dbClient);
                    setSelectedPaymentClientId(dbClient.id);
                    if (dbClient.name) setEditableClientName(dbClient.name);
                    if (dbClient.phone && !cPhone) setEditableClientPhone(dbClient.phone);
                }
            } catch (e) {
                console.error(e);
            }
        }
    };

    const handleSplitCashChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const val = Number(e.target.value);
        setSplitCashAmount(val);
        setSplitCardAmount(Math.max(0, editablePrice - val));
    };

    const handleResendWhatsApp = async (request: InspectionRequest) => {
        const rawPending = (request as any)?._rawPending;
        let clientName = '';
        let clientPhone = '';

        if (rawPending) {
            clientName = rawPending.client_name || '';
            clientPhone = rawPending.client_phone || '';
        }

        if (!clientPhone && request.client_id) {
            const client = clients.find(c => c.id === request.client_id);
            if (client) {
                if (!clientName) clientName = client.name || '';
                clientPhone = client.phone || '';
            }
        }

        if (!clientPhone && (request as any).client) {
            clientName = clientName || (request as any).client.name || '';
            clientPhone = (request as any).client.phone || '';
        }

        if (!clientName) {
            clientName = 'العميل';
        }

        const normalizedPhone = arabicToEnglishNumerals(String(clientPhone || ''));
        let phone = normalizedPhone.replace(/\D/g, '');
        if (phone.startsWith('00966')) {
            phone = phone.substring(2);
        } else if (phone.startsWith('05')) {
            phone = '966' + phone.substring(1);
        } else if (phone.length === 9 && phone.startsWith('5')) {
            phone = '966' + phone;
        }

        if (!phone || phone.length < 9) {
            addNotification({ title: 'خطأ', message: 'رقم هاتف العميل غير موجود أو غير صحيح.', type: 'error' });
            return;
        }

        const formatShortRequestNumber = (num: string | number) => {
            const str = String(num);
            if (str.length >= 4) {
                return str.replace(/(\d)(\d{3})$/, '$1-$2');
            }
            return str;
        };

        const shortReqNum = formatShortRequestNumber(request.request_number);
        let carDetails = 'غير محدد';
        if (request.car_snapshot) {
            carDetails = [request.car_snapshot.make_en, request.car_snapshot.model_en, request.car_snapshot.year].filter(Boolean).join(' ') || 'غير محدد';
        }

        const message = `*تذكير بالدفع — مركز الراشد*\n\nالمكرم *${clientName}* ،\nنُذكّركم بأن الطلب *\u200E#${shortReqNum}\u200E* بانتظار الدفع:\n\n▪️ السيارة: ${carDetails}\n💵 المبلغ: *《 ${request.price} ريال 》*\n\nيرجى السداد لدى *المحاسب لبدء الفحص* .\n\n*إدارة مركز الراشد*`;

        await sendWhatsAppMessage(phone, message, clientName);
    };

    const confirmPayment = async () => {
        if (!paymentRequest || isSubmittingPayment) return;
        if (!paymentMethod) {
            setPaymentError('يرجى تحديد طريقة دفع المبلغ أولاً.');
            addNotification({ title: 'تنبيه', message: 'يرجى تحديد طريقة دفع المبلغ أولاً.', type: 'warning' });
            return;
        }

        if (editablePrice < 0) {
            addNotification({ title: 'خطأ', message: 'يرجى إدخال مبلغ صحيح للطلب.', type: 'error' });
            return;
        }

        if (paymentMethod === PaymentType.Split) {
            if (splitCashAmount + splitCardAmount !== editablePrice) {
                addNotification({ title: 'خطأ', message: 'مجموع المبالغ لا يساوي قيمة الطلب.', type: 'error' });
                return;
            }
        }

        setIsSubmittingPayment(true);

        try {
            if ((paymentRequest as any)?._isPending && (paymentRequest as any)?._rawPending) {
                const officialReq = await convertPendingToOfficialRequest(
                    (paymentRequest as any)._rawPending,
                    paymentMethod as PaymentType,
                    paymentMethod === PaymentType.Split ? { cash: splitCashAmount, card: splitCardAmount } : undefined,
                    {
                        client_name: editableClientName,
                        client_phone: editableClientPhone,
                        price: editablePrice
                    }
                );

                if (sendWhatsAppStartNotify && whatsappApiStatus === 'connected' && paymentMethod !== PaymentType.Unpaid) {
                    const targetPhone = editableClientPhone || (paymentRequest as any)?._rawPending?.client_phone;
                    const targetName = editableClientName || (paymentRequest as any)?._rawPending?.client_name;
                    if (targetPhone && targetPhone !== '0000000000') {
                        const carSnapshot = officialReq.car_snapshot || (paymentRequest as any)?._rawPending?.car_snapshot;
                        const carDetails = [carSnapshot?.make_en, carSnapshot?.model_en, carSnapshot?.year].filter(Boolean).join(' ') || 'غير محدد';
                        const message = `*مركز الراشد* لخدمات فحص السيارات\n\nأهلاً وسهلاً بكم *${targetName || ''}،* ويسعدنا خدمتكم دائماً.\n\nيسرنا إفادتكم بتأكيد استلام مركبتكم وبدء الفحص الفني:\n\n──────────────────\n▪️ رقم الطلب: *\u200E#${officialReq.request_number}\u200E*\n▪️ السيارة: *${carDetails}*\n──────────────────\n\nفريقنا المختص يعمل الآن على إجراء الفحص الشامل و\nإعداد التقرير بكل دقة وعناية، وسنقوم بإشعاركم فور الانتهاء مباشرة.\n\nأسعدنا اختياركم لمركزنا، ونتمنى لكم يوماً سعيداً.\n\n*إدارة مركز الراشد*`;
                        await sendWhatsAppMessage(targetPhone, message, targetName, { suppressModal: true });
                    }
                }

                addNotification({ title: 'نجاح', message: 'تم استلام الدفعة وتفعيل الطلب ورسمنة الرقم التسلسلي الجديد.', type: 'success' });
                setIsPaymentModalOpen(false);
                setPaymentRequest(null);
                setSendWhatsAppStartNotify(true);
                showNewRequestSuccessModal(officialReq.id, officialReq.request_number, false);
                return;
            }

            const now = new Date().toISOString();
            const currentReq = requests.find(r => r.id === paymentRequest.id) || paymentRequest;

            let initialClient = paymentRequest.client_id ? clients.find(c => c.id === paymentRequest.client_id) : undefined;
            if (!initialClient && paymentRequest.client_id) {
                try {
                    const { data: dbClient } = await supabase
                        .from('clients')
                        .select('*')
                        .eq('id', paymentRequest.client_id)
                        .maybeSingle();
                    if (dbClient) {
                        initialClient = dbClient as Client;
                        ensureLocalClient(initialClient);
                    }
                } catch (e) {
                    console.warn('Failed to fetch initial client in payment modal:', e);
                }
            }

            const isInitialGeneralClient = Boolean(
                paymentRequest.client_id && (
                    paymentRequest.client_id === systemDefaultClient?.id ||
                    initialClient?.is_system_default ||
                    initialClient?.phone === '0000000000'
                )
            );

            const isCurrentInputGeneral = editableClientPhone === '0000000000' || (systemDefaultClient && editableClientPhone === systemDefaultClient.phone);
            const cleanInputPhone = cleanSaudiPhoneNumber(editableClientPhone) || editableClientPhone.replace(/\D/g, '');
            const cleanInitialPhone = initialClient ? (cleanSaudiPhoneNumber(initialClient.phone) || initialClient.phone?.replace(/\D/g, '')) : '';

            const isSamePhoneAsInitial = Boolean(
                initialClient &&
                !isInitialGeneralClient &&
                (
                    (cleanInitialPhone && cleanInputPhone && (
                        cleanInitialPhone === cleanInputPhone ||
                        (cleanInitialPhone.length >= 8 && cleanInputPhone.length >= 8 && cleanInitialPhone.slice(-8) === cleanInputPhone.slice(-8))
                    )) ||
                    (!cleanInitialPhone && !cleanInputPhone && (initialClient.phone || '').trim() === editableClientPhone.trim())
                )
            );

            // Determine target client ID
            let targetClientId: string | null = null;
            let resolvedClientRecord: Client | undefined = initialClient;

            if (isCurrentInputGeneral) {
                targetClientId = systemDefaultClient?.id || null;
                resolvedClientRecord = systemDefaultClient || undefined;
            } else if (selectedPaymentClientId) {
                targetClientId = selectedPaymentClientId;
                resolvedClientRecord = clients.find(c => c.id === selectedPaymentClientId);
            } else if (isSamePhoneAsInitial && initialClient) {
                // Same client as original - just update name if edited
                targetClientId = initialClient.id;
                const isGeneral = initialClient.is_system_default || initialClient.id === systemDefaultClient?.id || initialClient.phone === '0000000000';
                if (!isGeneral && editableClientName.trim() && (initialClient.name || '').trim() !== editableClientName.trim()) {
                    const updatedClient = { ...initialClient, name: editableClientName.trim() };
                    await updateClient(updatedClient);
                    resolvedClientRecord = updatedClient;
                }
            } else if (cleanInputPhone.length >= 8) {
                // Phone changed! Unlink previous client without modifying their record. Search or create new client.
                const searchPart = cleanInputPhone.slice(-8);
                const localMatch = clients.find(c => !c.is_system_default && c.phone && (cleanSaudiPhoneNumber(c.phone) === cleanInputPhone || c.phone.replace(/\D/g, '').endsWith(searchPart)));
                if (localMatch) {
                    targetClientId = localMatch.id;
                    resolvedClientRecord = localMatch;
                } else {
                    const existingDbClients = await searchClients(editableClientPhone);
                    const matched = existingDbClients.find(c => !c.is_system_default && c.phone && (cleanSaudiPhoneNumber(c.phone) === cleanInputPhone || c.phone.replace(/\D/g, '').endsWith(searchPart)));
                    if (matched) {
                        targetClientId = matched.id;
                        resolvedClientRecord = matched;
                        ensureLocalClient(matched);
                    } else if (editableClientName.trim()) {
                        const newClient = await addClient({
                            id: uuidv4(),
                            name: editableClientName.trim(),
                            phone: editableClientPhone.trim()
                        });
                        targetClientId = newClient.id;
                        resolvedClientRecord = newClient;
                    }
                }
            } else {
                targetClientId = paymentRequest.client_id || null;
            }

            const newLog = createActivityLog ? createActivityLog('تحصيل وتفعيل الطلب', `تم تحصيل المبلغ (${editablePrice} ريال - ${paymentMethod}) وتحديث وقت الطلب إلى وقت التحصيل الفعلي`) : null;
            const updatedLog = newLog ? [newLog, ...(currentReq.activity_log || [])] : (currentReq.activity_log || []);
            const snapshotName = editableClientName.trim() || resolvedClientRecord?.name || currentReq.client_snapshot?.name || currentReq.inspection_data?.client_snapshot?.name || '';
            const snapshotPhone = editableClientPhone.trim() || resolvedClientRecord?.phone || currentReq.client_snapshot?.phone || currentReq.inspection_data?.client_snapshot?.phone || '';
            const updatedSnapshot = (snapshotName || snapshotPhone) ? { name: snapshotName, phone: snapshotPhone } : undefined;

            await updateRequest({
                id: paymentRequest.id,
                status: RequestStatus.NEW,
                payment_type: paymentMethod,
                price: editablePrice,
                split_payment_details: paymentMethod === PaymentType.Split ? { cash: splitCashAmount, card: splitCardAmount } : undefined,
                created_at: now,
                activity_log: updatedLog,
                ...(targetClientId ? { client_id: targetClientId } : {}),
                ...(updatedSnapshot ? {
                    client_snapshot: updatedSnapshot,
                    inspection_data: {
                        ...(currentReq.inspection_data || {}),
                        client_snapshot: updatedSnapshot
                    }
                } : {})
            });

            if (sendWhatsAppStartNotify && whatsappApiStatus === 'connected') {
                const client = targetClientId ? clients.find(c => c.id === targetClientId) : null;
                const targetPhone = editableClientPhone || client?.phone;
                const targetName = editableClientName || client?.name;
                if (targetPhone) {
                    const carDetails = [paymentRequest.car_snapshot?.make_en, paymentRequest.car_snapshot?.model_en, paymentRequest.car_snapshot?.year].filter(Boolean).join(' ') || 'غير محدد';
                    let phone = targetPhone.replace(/\D/g, '');
                    if (phone.startsWith('05')) {
                        phone = '966' + phone.substring(1);
                    } else if (phone.length === 9 && phone.startsWith('5')) {
                        phone = '966' + phone;
                    }

                    const message = `*مركز الراشد* لخدمات فحص السيارات\n\nأهلاً وسهلاً بكم *${targetName || ''}،* ويسعدنا خدمتكم دائماً.\n\nيسرنا إفادتكم بتأكيد استلام مركبتكم وبدء الفحص الفني:\n\n──────────────────\n▪️ رقم الطلب: *\u200E#${paymentRequest.request_number}\u200E*\n▪️ السيارة: *${carDetails}*\n──────────────────\n\nفريقنا المختص يعمل الآن على إجراء الفحص الشامل و\nإعداد التقرير بكل دقة وعناية، وسنقوم بإشعاركم فور الانتهاء مباشرة.\n\nأسعدنا اختياركم لمركزنا، ونتمنى لكم يوماً سعيداً.\n\n*إدارة مركز الراشد*`;
                    await sendWhatsAppMessage(phone, message, targetName, { suppressModal: true });
                }
            }

            addNotification({ title: 'نجاح', message: 'تم استلام الدفعة وتفعيل الطلب.', type: 'success' });
            setIsPaymentModalOpen(false);
            const paidRequestId = paymentRequest.id;
            const paidRequestNumber = paymentRequest.request_number;
            setPaymentRequest(null);
            setSendWhatsAppStartNotify(true);
            showNewRequestSuccessModal(paidRequestId, paidRequestNumber, false);
        } catch (error) {
            console.error("Payment confirmation error:", error);
            addNotification({ title: 'خطأ', message: 'فشل معالجة الدفع.', type: 'error' });
        } finally {
            setIsSubmittingPayment(false);
        }
    };

    const handleDeleteSuccess = useCallback((id: string) => {
        if (serverFetchedData) {
            setServerFetchedData(prev => prev ? prev.filter(r => r.id !== id) : null);
        }
        setCarSearchResults(prev => prev ? prev.filter(r => r.id !== id) : null);
    }, [serverFetchedData]);

    const isLoadMoreVisible = searchedRequests === null && carSearchResults === null && serverFetchedData === null && hasMoreRequests && dateFilter === 'all';
    const isAnyFilterActive = requestNumberQuery.trim() !== '' || comprehensiveQuery.trim() !== '' || isCarSearchActive || statusFilter !== 'الكل' || employeeFilter !== 'الكل' || dateFilter !== 'today';
    const isMainSearchActive = Boolean(
        requestNumberQuery.trim() !== '' ||
        comprehensiveQuery.trim() !== '' ||
        (searchQuery && searchQuery.trim() !== '') ||
        isCarSearchActive ||
        isCarSearching ||
        carSearchResults !== null ||
        isSearchActive ||
        isSearching ||
        searchedRequests !== null
    );

    // Auto-Reset when attempting to create a new request
    useEffect(() => {
        if (isModalOpen && dateFilter !== 'today') {
            setDateFilter('today');
            addNotification({ 
                title: 'تصفير الفلتر', 
                message: 'تمت العودة لطلبات اليوم لضمان ظهور الطلب الجديد بعد إكماله.', 
                type: 'info' 
            });
        }
    }, [isModalOpen, dateFilter, setDateFilter, addNotification]);

    const [displayLimit, setDisplayLimit] = useSessionStorage<number>('requests_display_limit', 20);
    const [isPaginatingLocal, setIsPaginatingLocal] = useState(false);

    const prevFiltersRef = useRef({
        dateFilter, paymentFilter, statusFilter, employeeFilter, requestNumberQuery, comprehensiveQuery, waitingSearchTerm
    });

    useEffect(() => {
        const prev = prevFiltersRef.current;
        if (
            prev.dateFilter !== dateFilter ||
            prev.paymentFilter !== paymentFilter ||
            prev.statusFilter !== statusFilter ||
            prev.employeeFilter !== employeeFilter ||
            prev.requestNumberQuery !== requestNumberQuery ||
            prev.comprehensiveQuery !== comprehensiveQuery ||
            prev.waitingSearchTerm !== waitingSearchTerm
        ) {
            setDisplayLimit(20);
            prevFiltersRef.current = {
                dateFilter, paymentFilter, statusFilter, employeeFilter, requestNumberQuery, comprehensiveQuery, waitingSearchTerm
            };
        }
    }, [dateFilter, paymentFilter, statusFilter, employeeFilter, requestNumberQuery, comprehensiveQuery, waitingSearchTerm, setDisplayLimit]);

    const { dataToDisplay, waitingPaymentRequests, carsWithHistory } = useMemo(() => {
        let sourceData: InspectionRequest[];

        if (isCarSearchActive) {
            sourceData = carSearchResults || [];
        }
        else if (searchedRequests !== null) {
            sourceData = searchedRequests;
        }
        else if (serverFetchedData !== null) {
            sourceData = serverFetchedData;
        }
        else {
            // Requirement: "Don't show any data until all data is loaded and then apply filter"
            // If we have a filter active (including default 'today'), we wait for serverFetchedData
            // and don't fallback to the global 'requests' list (top 50) which would be misleading.
            sourceData = (dateFilter !== 'all' || paymentFilter !== 'الكل') ? [] : requests;
        }

        // Map to keep track of identifiers across all local requests
        const identifierToRequestCount = new Map<string, number>();
        requests.forEach(req => {
            const car = cars.find(c => c.id === req.car_id);
            if (car) {
                if (car.plate_number) {
                    const p = car.plate_number.trim();
                    identifierToRequestCount.set(p, (identifierToRequestCount.get(p) || 0) + 1);
                }
                if (car.plate_number_en) {
                    const p = car.plate_number_en.trim();
                    identifierToRequestCount.set(p, (identifierToRequestCount.get(p) || 0) + 1);
                }
                if (car.vin) {
                    const v = car.vin.trim();
                    identifierToRequestCount.set(v, (identifierToRequestCount.get(v) || 0) + 1);
                }
            }
        });

        const carsWithHistorySet = new Set<string>();
        identifierToRequestCount.forEach((count, identifier) => {
            if (count > 1) {
                carsWithHistorySet.add(identifier);
            }
        });

        const formattedPending: InspectionRequest[] = (pendingRequests || []).map(p => {
            const matchingClient = clients.find(c => c.name === p.client_name || c.phone === p.client_phone);
            const clientId = matchingClient ? matchingClient.id : '';

            return {
                id: p.id,
                request_number: formatPendingNumber(p.pending_number),
                client_id: clientId,
                car_id: '',
                car_snapshot: p.car_snapshot || {
                    make_ar: '', make_en: '', model_ar: '', model_en: '', year: p.car_year || new Date().getFullYear(),
                    plate_number: p.plate_number || '', plate_number_en: p.plate_number_en || '', vin: p.vin || ''
                },
                inspection_type_id: p.inspection_type_id,
                payment_type: PaymentType.WaitingPayment,
                price: p.price,
                status: RequestStatus.WAITING_PAYMENT,
                created_at: p.created_at,
                employee_id: p.employee_id || '',
                broker: p.broker,
                payment_note: p.payment_note,
                _isPending: true,
                _rawPending: p
            } as any;
        });

        const legacyWaiting = sourceData.filter(r => r.status === RequestStatus.WAITING_PAYMENT);

        let waitingReqs: InspectionRequest[] = [];
        let otherReqs: InspectionRequest[] = [];

        if (authUser?.role !== 'receptionist') {
            waitingReqs = [...formattedPending, ...legacyWaiting];
            otherReqs = sourceData.filter(r => r.status !== RequestStatus.WAITING_PAYMENT);
        } else {
            otherReqs = sourceData;
        }

        if (waitingSearchTerm.trim()) {
            waitingReqs = waitingReqs.filter(r => String(r.request_number).includes(waitingSearchTerm.trim()));
        }

        let statusFilteredReqs = isCarSearchActive
            ? [...otherReqs]
            : otherReqs.filter(req => {
                if (statusFilter === 'الكل') return true;
                if (statusFilter === 'active') return req.status === RequestStatus.NEW || req.status === RequestStatus.IN_PROGRESS;
                return req.status === statusFilter;
            });

        if (!isCarSearchActive && employeeFilter !== 'الكل') {
            statusFilteredReqs = statusFilteredReqs.filter(req => req.employee_id === employeeFilter);
        }

        if (!can('view_completed_requests')) {
            statusFilteredReqs = statusFilteredReqs.filter(req => req.status !== RequestStatus.COMPLETE);
        }

        statusFilteredReqs.sort((a, b) => {
            if (isCarSearchActive) {
                return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
            }

            const aIsComplete = a.status === RequestStatus.COMPLETE;
            const bIsComplete = b.status === RequestStatus.COMPLETE;
            
            if (!disableAutoSortRequests) {
                if (aIsComplete && !bIsComplete) return 1;
                if (!aIsComplete && bIsComplete) return -1;
            }

            const dateA = new Date(a.created_at);
            const dateB = new Date(b.created_at);
            // Adjust for 4 AM shift start: treat 00:00-03:59 as "next day" (add 24h) for sorting
            if (dateA.getHours() < 4) dateA.setHours(dateA.getHours() + 24);
            if (dateB.getHours() < 4) dateB.setHours(dateB.getHours() + 24);
            return dateB.getTime() - dateA.getTime();
        });

        return { dataToDisplay: statusFilteredReqs, waitingPaymentRequests: waitingReqs, carsWithHistory: carsWithHistorySet };
    }, [requests, pendingRequests, clients, cars, searchedRequests, carSearchResults, isCarSearchActive, serverFetchedData, statusFilter, employeeFilter, authUser, waitingSearchTerm, can, disableAutoSortRequests]);


    const [serverCarsWithHistory, setServerCarsWithHistory] = useState<Set<string>>(new Set());
    const checkedHistoryCarsRef = useRef<Set<string>>(new Set());
    const lastHistoryInvalidatedReqIdRef = useRef<string | null>(null);
    const seenHistoryReqIdsRef = useRef<Set<string>>(new Set());

    const getCarHistorySignature = useCallback((car: Car) => {
        return `${car.id}|${(car.plate_number || '').trim()}|${(car.plate_number_en || '').trim()}|${(car.vin || '').trim()}`;
    }, []);

    const invalidateCarHistorySignatureForRequest = useCallback((req: InspectionRequest) => {
        const reqCar = carsRef.current.find(c => c.id === req.car_id);
        const tokens = [
            req.car_id,
            reqCar?.plate_number?.trim(),
            reqCar?.plate_number_en?.trim(),
            reqCar?.vin?.trim(),
            req.car_snapshot?.plate_number?.trim(),
            req.car_snapshot?.plate_number_en?.trim(),
            req.car_snapshot?.vin?.trim()
        ].filter((t): t is string => Boolean(t));

        if (tokens.length > 0) {
            for (const sig of Array.from(checkedHistoryCarsRef.current)) {
                const parts = sig.split('|').filter(Boolean);
                if (tokens.some(t => parts.includes(t))) {
                    checkedHistoryCarsRef.current.delete(sig);
                }
            }
        }
    }, []);

    useEffect(() => {
        if (!incomingRequest || lastHistoryInvalidatedReqIdRef.current === incomingRequest.id) return;
        lastHistoryInvalidatedReqIdRef.current = incomingRequest.id;
        seenHistoryReqIdsRef.current.add(incomingRequest.id);
        invalidateCarHistorySignatureForRequest(incomingRequest);
    }, [incomingRequest, invalidateCarHistorySignatureForRequest]);

    useEffect(() => {
        if (!requests || requests.length === 0) return;
        if (seenHistoryReqIdsRef.current.size === 0) {
            requests.forEach(r => seenHistoryReqIdsRef.current.add(r.id));
            return;
        }
        const newlyAdded = requests.filter(r => !seenHistoryReqIdsRef.current.has(r.id));
        if (newlyAdded.length === 0) return;
        newlyAdded.forEach(r => seenHistoryReqIdsRef.current.add(r.id));
        if (newlyAdded.length <= 5) {
            newlyAdded.forEach(r => invalidateCarHistorySignatureForRequest(r));
        }
    }, [requests, invalidateCarHistorySignatureForRequest]);

    useEffect(() => {
        const fetchHistory = async () => {
             const uniqueCars = Array.from(new Set(dataToDisplay.map(r => r.car_id)))
                .map(id => carsRef.current.find(c => c.id === id))
                .filter(Boolean) as Car[];
             
             if (uniqueCars.length === 0) return;

             const uncheckedCars = uniqueCars.filter(c => !checkedHistoryCarsRef.current.has(getCarHistorySignature(c)));
             if (uncheckedCars.length === 0) return;

             const plates = Array.from(new Set(uncheckedCars.map(c => c.plate_number?.trim()).filter(Boolean))) as string[];
             const platesEn = Array.from(new Set(uncheckedCars.map(c => c.plate_number_en?.trim()).filter(Boolean))) as string[];
             const vins = Array.from(new Set(uncheckedCars.map(c => c.vin?.trim()).filter(Boolean))) as string[];

             if (plates.length === 0 && platesEn.length === 0 && vins.length === 0) {
                 uncheckedCars.forEach(c => checkedHistoryCarsRef.current.add(getCarHistorySignature(c)));
                 return;
             }

             const newHistorySet = new Set<string>();

             // Fetch all car IDs from DB that match these identifiers to check history across technical duplicates
             let filterOr = '';
             if (plates.length > 0) filterOr += `plate_number.in.(${plates.map(p => `"${p}"`).join(',')})`;
             if (platesEn.length > 0) filterOr += (filterOr ? ',' : '') + `plate_number_en.in.(${platesEn.map(p => `"${p}"`).join(',')})`;
             if (vins.length > 0) filterOr += (filterOr ? ',' : '') + `vin.in.(${vins.map(v => `"${v}"`).join(',')})`;

             const { data: matchingCars, error: carsErr } = await supabase
                 .from('cars')
                 .select('id, plate_number, plate_number_en, vin')
                 .or(filterOr);

             if (carsErr) return;

             if (matchingCars && matchingCars.length > 0) {
                 const matchingCarIds = matchingCars.map(c => c.id);
                 
                 // Check if these car IDs have more than 1 request total in the system
                 const { data: requestCounts, error: reqCountErr } = await supabase
                     .from('inspection_requests')
                     .select('car_id')
                     .in('car_id', matchingCarIds);

                 if (reqCountErr) return;

                 if (requestCounts) {
                     const identifierToCount = new Map<string, number>();
                     
                     requestCounts.forEach(rc => {
                         const carRecord = matchingCars.find(c => c.id === rc.car_id);
                         if (carRecord) {
                             if (carRecord.plate_number) {
                                 const p = carRecord.plate_number.trim();
                                 identifierToCount.set(p, (identifierToCount.get(p) || 0) + 1);
                             }
                             if (carRecord.plate_number_en) {
                                 const p = carRecord.plate_number_en.trim();
                                 identifierToCount.set(p, (identifierToCount.get(p) || 0) + 1);
                             }
                             if (carRecord.vin) {
                                 const v = carRecord.vin.trim();
                                 identifierToCount.set(v, (identifierToCount.get(v) || 0) + 1);
                             }
                         }
                     });

                     identifierToCount.forEach((count, identifier) => {
                         if (count > 1) newHistorySet.add(identifier);
                     });
                 }
             }

             uncheckedCars.forEach(c => checkedHistoryCarsRef.current.add(getCarHistorySignature(c)));
             
             if (newHistorySet.size > 0) {
                 setServerCarsWithHistory(prev => {
                     const next = new Set(prev);
                     newHistorySet.forEach(id => next.add(id));
                     return next;
                 });
             }
        };

        const timeoutId = setTimeout(fetchHistory, 1000);
        return () => clearTimeout(timeoutId);
    }, [dataToDisplay, getCarHistorySignature]);

    const combinedCarsWithHistory = useMemo(() => {
        const combined = new Set(carsWithHistory);
        serverCarsWithHistory.forEach(id => combined.add(id));
        return combined;
    }, [carsWithHistory, serverCarsWithHistory]);

    const totalCount = dbTotalCount !== null && searchedRequests === null ? dbTotalCount : (dataToDisplay.length + waitingPaymentRequests.length);
    const newCount = dataToDisplay.filter(r => r.status === RequestStatus.NEW).length;
    const inProgressCount = dataToDisplay.filter(r => r.status === RequestStatus.IN_PROGRESS).length;
    const completeCount = dataToDisplay.filter(r => r.status === RequestStatus.COMPLETE).length;

    const activeFilterClasses = 'bg-white dark:bg-slate-700 shadow-md text-blue-600 dark:text-blue-400';
    const inactiveFilterClasses = 'text-slate-600 dark:text-slate-400 hover:bg-white/50 dark:hover:bg-slate-800/50';

    const DateFilterButton: React.FC<{ filter: 'all' | 'today' | 'yesterday' | 'month' | 'range'; label: string }> = ({ filter, label }) => (
        <button
            onClick={() => {
                setDateFilter(filter);
                setPaymentFilter('الكل');
            }}
            className={`flex-1 md:flex-1 min-w-[80px] md:min-w-0 text-center font-bold py-2 px-3 rounded-lg transition-all duration-200 text-xs sm:text-sm whitespace-nowrap ${dateFilter === filter ? activeFilterClasses : inactiveFilterClasses}`}
        >
            {label}
        </button>
    );

    const sortedEmployeesForFilter = useMemo(() => {
        if (!employees || employees.length === 0) return { activeEmps: [], inactiveEmps: [] };
        
        // Use all available requests in context to establish recent activity heuristics
        const employeeCounts: Record<string, number> = {};
        requests.forEach(req => {
            if (req.employee_id) {
                employeeCounts[req.employee_id] = (employeeCounts[req.employee_id] || 0) + 1;
            }
        });

        // Separate active and inactive
        const activeEmps = employees.filter(emp => emp.is_active !== false);
        const inactiveEmps = employees.filter(emp => emp.is_active === false);

        // Sort descending by count
        const sortByCountDesc = (a: Employee, b: Employee) => {
            const countA = employeeCounts[a.id] || 0;
            const countB = employeeCounts[b.id] || 0;
            if (countB !== countA) return countB - countA;
            return a.name.localeCompare(b.name, 'ar');
        };

        // Create new arrays before sorting to avoid mutating state directly
        const sortedActive = [...activeEmps].sort(sortByCountDesc);
        const sortedInactive = [...inactiveEmps].sort(sortByCountDesc);

        return { activeEmps: sortedActive, inactiveEmps: sortedInactive };
    }, [employees, requests]);

    const creatorEmployee = useMemo(() => {
        if (!paymentRequest || !employees) return null;
        return employees.find(e => e.id === paymentRequest.employee_id);
    }, [paymentRequest, employees]);

    const paginatedDataToDisplay = useMemo(() => {
        if (isCarSearchActive) {
            return dataToDisplay;
        }
        return dataToDisplay.slice(0, displayLimit);
    }, [dataToDisplay, displayLimit, isCarSearchActive]);

    const handleLoadMore = useCallback(() => {
        // First try to show more of what we already have locally
        if (displayLimit < dataToDisplay.length) {
            setIsPaginatingLocal(true);
            // Small delay for smooth transition effect
            setTimeout(() => {
                setDisplayLimit(prev => prev + 20);
                setIsPaginatingLocal(false);
            }, 100);
            return;
        }

        // If we showed everything locally, only then fetch from server if possible
        if (isLoadMoreVisible && !isLoadingMore) {
            loadMoreRequests();
        }
    }, [displayLimit, dataToDisplay.length, isLoadMoreVisible, isLoadingMore, loadMoreRequests]);

    return (
        <div className="container mx-auto">
            <div className="flex flex-col md:grid md:grid-cols-3 items-center w-full mb-8 gap-4">
                {/* 1. Page Title (Right) */}
                <div className="text-center md:text-right w-full relative" ref={actionsMenuRef}>
                    <button 
                        onClick={() => setIsActionsMenuOpen(!isActionsMenuOpen)}
                        className="flex items-center justify-center md:justify-start gap-2 w-full hover:opacity-80 transition-opacity"
                    >
                        <h2 className="text-3xl font-bold text-slate-800 dark:text-slate-200">إدارة الطلبات</h2>
                        {can('create_requests') && (
                            <Icon name="chevron-down" className={`w-6 h-6 text-slate-500 transition-transform ${isActionsMenuOpen ? 'rotate-180' : ''}`} />
                        )}
                    </button>
                    
                    {isActionsMenuOpen && can('create_requests') && (
                        <div className="absolute top-full right-0 mt-2 w-48 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-100 dark:border-slate-700 z-50 overflow-hidden">
                            <button
                                onClick={() => { setIsImportModalOpen(true); setIsActionsMenuOpen(false); }}
                                className="w-full text-right px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-700/50 flex items-center gap-3 text-sm font-medium text-slate-700 dark:text-slate-300 transition-colors"
                            >
                                <Icon name="upload" className="w-4 h-4 text-blue-500" />
                                <span>استيراد طلبات</span>
                            </button>
                            <button
                                onClick={() => { setIsExportModalOpen(true); setIsActionsMenuOpen(false); }}
                                className="w-full text-right px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-700/50 flex items-center gap-3 text-sm font-medium text-slate-700 dark:text-slate-300 transition-colors border-t border-slate-100 dark:border-slate-700"
                            >
                                <Icon name="download" className="w-4 h-4 text-emerald-500" />
                                <span>تصدير طلبات</span>
                            </button>
                        </div>
                    )}
                </div>

                {/* 2. Main Actions (Center) */}
                {can('create_requests') && (
                    <div className="flex flex-row gap-3 justify-center items-center flex-wrap w-full md:col-start-2">
                        <Button 
                            onClick={() => {
                                setIsCustomDateMode(false);
                                setIsModalOpen(true);
                            }} 
                            leftIcon={<PlusIcon className="w-5 h-5" />}
                            className="shadow-lg shadow-blue-500/20 hover:shadow-blue-500/40 hover:-translate-y-1 transition-all px-6 py-2.5 font-bold text-base whitespace-nowrap"
                        >
                            إنشاء طلب جديد
                        </Button>

                        {can('create_custom_date_request') && (
                            <Button 
                                onClick={() => {
                                    setIsCustomDateMode(true);
                                    setIsModalOpen(true);
                                }} 
                                leftIcon={
                                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
                                }
                                className="shadow-lg shadow-amber-500/10 hover:shadow-amber-500/30 hover:-translate-y-1 transition-all px-5 py-2.5 font-bold text-base bg-amber-500 hover:bg-amber-600 border border-transparent text-white dark:bg-amber-600 dark:hover:bg-amber-700 whitespace-nowrap"
                            >
                                إنشاء طلب بتاريخ مخصص
                            </Button>
                        )}
                    </div>
                )}

                {/* 3. Empty Spacer for Grid Balance (Left) */}
                <div className="hidden md:block"></div>
            </div>

            {/* The Hybrid Hub: Reservations Accordion */}
            {!isSearchActive && (
                <div className="mb-6 animate-fade-in">
                    <button
                        onClick={() => setIsReservationsAccordionOpen(!isReservationsAccordionOpen)}
                        className={`w-full flex items-center justify-between p-4 rounded-xl transition-all duration-300 shadow-sm border ${
                            isReservationsAccordionOpen 
                            ? 'bg-blue-600 text-white border-blue-500' 
                            : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                        }`}
                    >
                        <div className="flex items-center gap-3">
                            <div className={`p-2 rounded-lg ${isReservationsAccordionOpen ? 'bg-white/20' : 'bg-blue-50 dark:bg-blue-900/30'}`}>
                                <Icon name="calendar-check" className={`w-5 h-5 ${isReservationsAccordionOpen ? 'text-white' : 'text-blue-600'}`} />
                            </div>
                            <span className="font-bold text-lg">حجوزات اليوم الواردة</span>
                            {todayNewReservationsCount > 0 && (
                                <span className="bg-red-500 text-white text-xs font-bold px-2 py-0.5 rounded-full animate-bounce">
                                    {todayNewReservationsCount}
                                </span>
                            )}
                        </div>
                        <Icon 
                            name="chevron-down" 
                            className={`w-6 h-6 transition-transform duration-300 ${isReservationsAccordionOpen ? 'rotate-180' : ''}`} 
                        />
                    </button>

                    {isReservationsAccordionOpen && (
                        <div className="mt-2 bg-white dark:bg-slate-800 rounded-xl shadow-xl border border-slate-200 dark:border-slate-700 overflow-hidden animate-slide-in-down">
                            <div className="p-4 border-b border-slate-100 dark:border-slate-700 flex flex-col md:flex-row gap-4 items-center justify-between bg-slate-50/50 dark:bg-slate-900/20">
                                <div className="flex items-center bg-slate-100 dark:bg-slate-900/50 p-1 rounded-lg shadow-inner w-full md:w-auto">
                                    <button
                                        onClick={() => setReservationMiniFilter('today')}
                                        className={`px-4 py-1.5 rounded-md text-xs font-bold transition-all ${reservationMiniFilter === 'today' ? 'bg-white dark:bg-slate-700 shadow-sm text-blue-600' : 'text-slate-500'}`}
                                    >
                                        اليوم
                                    </button>
                                    <button
                                        onClick={() => setReservationMiniFilter('yesterday')}
                                        className={`px-4 py-1.5 rounded-md text-xs font-bold transition-all ${reservationMiniFilter === 'yesterday' ? 'bg-white dark:bg-slate-700 shadow-sm text-blue-600' : 'text-slate-500'}`}
                                    >
                                        أمس
                                    </button>
                                    <button
                                        onClick={() => setReservationMiniFilter('all')}
                                        className={`px-4 py-1.5 rounded-md text-xs font-bold transition-all ${reservationMiniFilter === 'all' ? 'bg-white dark:bg-slate-700 shadow-sm text-blue-600' : 'text-slate-500'}`}
                                    >
                                        الكل
                                    </button>
                                </div>

                                <div className="relative w-full md:w-64">
                                    <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
                                        <SearchIcon className="h-4 w-4 text-slate-400" />
                                    </span>
                                    <input
                                        type="text"
                                        placeholder="بحث ذكي (رقم، عميل، سيارة، هاتف)..."
                                        value={reservationMiniSearchTerm}
                                        onChange={(e) => setReservationMiniSearchTerm(e.target.value)}
                                        className="block w-full p-2 pl-9 border border-slate-200 dark:border-slate-600 rounded-lg text-xs bg-white dark:bg-slate-700 focus:ring-2 focus:ring-blue-500"
                                    />
                                    {isSearchingReservations && (
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2">
                                            <RefreshCwIcon className="w-3 h-3 animate-spin text-blue-500" />
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="overflow-x-auto">
                                <table className="w-full text-right text-sm">
                                    <thead className="bg-slate-50 dark:bg-slate-900/30 text-slate-500 dark:text-slate-400 font-bold text-[10px] uppercase tracking-wider">
                                        <tr>
                                            <th className="p-3">رقم الحجز</th>
                                            <th className="p-3">السيارة</th>
                                            <th className="p-3">العميل</th>
                                            <th className="p-3">الملاحظات</th>
                                            <th className="p-3">الحالة</th>
                                            <th className="p-3 text-center">الإجراء</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                                        {filteredMiniReservations.map(res => {
                                            const isWhatsApp = res.source_text?.toLowerCase().includes('whatsapp') || res.source_text?.includes('واتساب');
                                            
                                            return (
                                                <tr key={res.id} className="hover:bg-blue-50/30 dark:hover:bg-blue-900/10 transition-colors">
                                                    <td className="p-3 font-mono text-xs">
                                                        <div className="flex items-center gap-2">
                                                            <span className="text-blue-600 dark:text-blue-400 font-bold">
                                                                {res.reservation_number ? `#RSV-${String(res.reservation_number).padStart(4, '0')}` : '---'}
                                                            </span>
                                                            {isWhatsApp && (
                                                                <div className="bg-green-100 dark:bg-green-900/30 p-1 rounded-full" title="حجز واتساب">
                                                                    <WhatsappIcon className="w-3 h-3 text-green-600 dark:text-green-400" />
                                                                </div>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="p-3">
                                                        <div className="font-medium text-slate-700 dark:text-slate-300">
                                                            {(() => {
                                                                const make = carMakes.find(m => m.id === res.car_make_id);
                                                                const model = carModels.find(m => m.id === res.car_model_id);
                                                                if (make && model) {
                                                                    return `${make.name_en} ${model.name_en}`;
                                                                }
                                                                return res.car_details;
                                                            })()}
                                                        </div>
                                                        <div className="text-[10px] text-slate-400 font-mono">{res.plate_text}</div>
                                                    </td>
                                                    <td className="p-3">
                                                        <div className="font-bold text-slate-800 dark:text-slate-200">{res.client_name}</div>
                                                        <div className="text-[10px] text-slate-500 font-mono">{res.client_phone}</div>
                                                    </td>
                                                    <td className="p-3 max-w-[150px]">
                                                        {res.notes ? (
                                                            <div 
                                                                className="relative overflow-hidden cursor-pointer hover:text-blue-500 transition-colors"
                                                                onClick={() => setSelectedNote(res.notes || null)}
                                                            >
                                                                <div className={`${res.notes.length > 25 ? 'animate-marquee whitespace-nowrap' : ''} text-xs text-slate-600 dark:text-slate-400`}>
                                                                    {res.notes}
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <span className="text-slate-300 dark:text-slate-600 text-xs">-</span>
                                                        )}
                                                    </td>
                                                    <td className="p-3">
                                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                                            res.status === 'new' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300' :
                                                            res.status === 'confirmed' ? 'bg-green-100 text-green-700 dark:bg-green-900/40 dark:text-green-300' :
                                                            res.status === 'converted' ? 'bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-400' :
                                                            'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                                                        }`}>
                                                            {res.status === 'new' ? 'جديد' : 
                                                             res.status === 'confirmed' ? 'مؤكد' : 
                                                             res.status === 'converted' ? 'تم الاعتماد' : 'ملغي'}
                                                        </span>
                                                    </td>
                                                    <td className="p-3 text-center">
                                                        <button
                                                            onClick={() => handleConvertReservation(res)}
                                                            disabled={res.status === 'converted'}
                                                            className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-bold transition-all shadow-sm ${
                                                                res.status === 'converted' 
                                                                ? 'bg-slate-200 text-slate-400 cursor-not-allowed' 
                                                                : 'bg-green-500 hover:bg-green-600 text-white'
                                                            }`}
                                                        >
                                                            <Icon name="refresh-cw" className="w-3 h-3" />
                                                            <span>اعتماد الحجز</span>
                                                        </button>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                        {filteredMiniReservations.length === 0 && (
                                            <tr>
                                                <td colSpan={6} className="p-8 text-center text-slate-400 italic text-xs">
                                                    {isSearchingReservations ? 'جاري البحث...' : 'لا توجد حجوزات تطابق البحث'}
                                                </td>
                                            </tr>
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </div>
            )}

            <div className="bg-white dark:bg-slate-800 rounded-xl shadow-lg p-4 mb-6 space-y-4 animate-slide-in-down">
                {!isSearchActive && can('view_requests_stats_cards') && (
                    <>
                        {showStats ? (
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 animate-fade-in">
                                <StatBlock title="إجمالي المعروض" count={totalCount} icon={<FileTextIcon />} color="#3b82f6" />
                                <StatBlock title="جديد" count={newCount} icon={<SparklesIcon className="animate-pulse" />} color="#8b5cf6" />
                                <StatBlock title="قيد التنفيذ" count={inProgressCount} icon={<RefreshCwIcon className="animate-spin" />} color="#f59e0b" />
                                <StatBlock title="مكتمل" count={completeCount} icon={<CheckCircleIcon />} color="#10b981" />
                            </div>
                        ) : (
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                                <Skeleton className="h-24 rounded-lg" />
                                <Skeleton className="h-24 rounded-lg" />
                                <Skeleton className="h-24 rounded-lg" />
                                <Skeleton className="h-24 rounded-lg" />
                            </div>
                        )}
                    </>
                )}

                <div className={`${!isSearchActive ? 'border-t border-slate-200 dark:border-slate-700 pt-4' : ''} space-y-4`}>
                    {!isSearchActive && can('view_requests_date_filters') && dateFilter !== 'today' && (
                        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-400 p-3 rounded-lg flex items-center justify-between shadow-sm animate-fade-in text-sm font-semibold flex-col sm:flex-row gap-3">
                            <div className="flex items-center gap-2">
                                <AlertTriangleIcon className="w-5 h-5 flex-shrink-0" />
                                <span>تنبيه: أنت الآن تعرض طلبات ({
                                    dateFilter === 'yesterday' ? 'أمس' : 
                                    dateFilter === 'month' ? 'هذا الشهر' : 
                                    dateFilter === 'range' ? 'نطاق محدد' : 'الكل'
                                }). تأكد من العودة إلى طلبات اليوم لاستقبال العمل الجديد.</span>
                            </div>
                            <Button size="sm" variant="secondary" className="border-amber-400 text-amber-700 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-400 dark:hover:bg-amber-900/40 w-full sm:w-auto shrink-0" onClick={() => { setDateFilter('today'); setPaymentFilter('الكل'); }}>
                                العودة لطلبات اليوم
                            </Button>
                        </div>
                    )}

                    {!isSearchActive && can('view_requests_date_filters') && (
                        <div className="bg-slate-100 dark:bg-slate-900/50 p-1 rounded-xl shadow-inner w-full overflow-x-auto no-scrollbar">
                            <div className="flex items-center min-w-max md:min-w-0 md:w-full gap-1">
                                <DateFilterButton filter="today" label="اليوم" />
                                <DateFilterButton filter="yesterday" label="أمس" />
                                <DateFilterButton filter="month" label="هذا الشهر" />
                                <DateFilterButton filter="range" label="نطاق محدد" />
                                <DateFilterButton filter="all" label="الكل" />
                            </div>
                        </div>
                    )}

                    {!isSearchActive && can('view_requests_date_filters') && dateFilter === 'range' && (
                        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end pt-2 animate-fade-in">
                            <div>
                                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">من تاريخ</label>
                                <CustomDatePicker 
                                    value={rangeStartDate} 
                                    onChange={setRangeStartDate} 
                                    className={formInputClasses.replace('p-3 pl-10', 'p-2.5')} 
                                    placeholder="من تاريخ"
                                    maxDate={rangeEndDate ? new Date(rangeEndDate) : undefined}
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">إلى تاريخ</label>
                                <CustomDatePicker 
                                    value={rangeEndDate} 
                                    onChange={setRangeEndDate} 
                                    className={formInputClasses.replace('p-3 pl-10', 'p-2.5')} 
                                    placeholder="إلى تاريخ"
                                    minDate={rangeStartDate ? new Date(rangeStartDate) : undefined}
                                />
                            </div>
                            <div className="md:col-span-2">
                                <Button onClick={handleApplyCustomRange} disabled={isFetchingDateRange || !rangeStartDate || !rangeEndDate}>
                                    {isFetchingDateRange ? 'جاري البحث...' : 'تطبيق'}
                                </Button>
                            </div>
                        </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
                        <div className={`relative ${!isSearchActive ? 'md:col-span-2' : 'md:col-span-4'} flex items-center gap-2 flex-wrap sm:flex-nowrap`}>
                            <div className="relative flex-grow min-w-[140px]">
                                <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
                                    <SearchIcon className="h-5 w-5 text-slate-400" />
                                </span>
                                <input
                                    id="order-id-search"
                                    name="order-id-search"
                                    type="text"
                                    placeholder="بحث برقم الطلب"
                                    value={requestNumberQuery}
                                    onChange={handleRequestNumberQueryChange}
                                    className={searchInputClasses}
                                />
                            </div>
                            <div className="relative flex-grow min-w-[170px]">
                                <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
                                    <SearchIcon className="h-5 w-5 text-slate-400" />
                                </span>
                                <input
                                    id="general-search"
                                    name="general-search"
                                    type="text"
                                    placeholder="بحث بالعميل، الهاتف، السيارة..."
                                    value={comprehensiveQuery}
                                    onChange={handleComprehensiveQueryChange}
                                    className={searchInputClasses}
                                />
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <Button
                                    variant={isCarSearchPanelOpen || isCarSearchActive ? 'primary' : 'secondary'}
                                    onClick={() => setIsCarSearchPanelOpen(prev => !prev)}
                                    className={`p-3 flex items-center gap-1.5 whitespace-nowrap ${
                                        isCarSearchActive && !isCarSearchPanelOpen
                                            ? 'ring-2 ring-blue-400 ring-offset-1 dark:ring-offset-slate-800'
                                            : ''
                                    }`}
                                    title="بحث مخصص بمواصفات السيارة (الشركة، الموديل، السنة)"
                                >
                                    <CarIcon className="w-5 h-5" />
                                    <span className="text-xs font-bold">بحث بالسيارة</span>
                                </Button>
                                <Button variant="secondary" onClick={() => setIsScannerOpen(true)} className="p-3" title="مسح الرمز ضوئياً">
                                    <Icon name="scan-plate" className="w-5 h-5" />
                                </Button>
                            </div>
                        </div>
                        
                        {!isSearchActive && (
                            <>
                                <div className="relative">
                                    <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
                                        <FilterIcon className="h-5 w-5 text-slate-400" />
                                    </span>
                                    <select
                                        value={statusFilter}
                                        onChange={(e) => setStatusFilter(e.target.value as RequestStatus | 'الكل' | 'active')}
                                        className={`${searchInputClasses} appearance-none`}
                                    >
                                        <option value="الكل">فلترة حسب الحالة (الكل)</option>
                                        <option value="active">نشط (جديد + قيد التنفيذ)</option>
                                        <option value={RequestStatus.NEW}>جديد</option>
                                        <option value={RequestStatus.IN_PROGRESS}>قيد التنفيذ</option>
                                        <option value={RequestStatus.COMPLETE}>مكتمل</option>
                                    </select>
                                </div>
                                <div className="relative">
                                    <span className="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none">
                                        <Icon name="employee" className="h-5 w-5 text-slate-400" />
                                    </span>
                                    <select
                                        value={employeeFilter}
                                        onChange={(e) => setEmployeeFilter(e.target.value)}
                                        className={`${searchInputClasses} appearance-none`}
                                    >
                                        <option value="الكل">فلترة حسب الموظف (الكل)</option>
                                        
                                        {sortedEmployeesForFilter.activeEmps.length > 0 && (
                                            <optgroup label="الموظفين النشطين">
                                                {sortedEmployeesForFilter.activeEmps.map(emp => (
                                                    <option key={emp.id} value={emp.id}>{emp.name}</option>
                                                ))}
                                            </optgroup>
                                        )}
                                        
                                        {sortedEmployeesForFilter.inactiveEmps.length > 0 && (
                                            <optgroup label="الموظفين غير النشطين">
                                                {sortedEmployeesForFilter.inactiveEmps.map(emp => (
                                                    <option key={emp.id} value={emp.id}>
                                                        {emp.name} (غير نشط)
                                                    </option>
                                                ))}
                                            </optgroup>
                                        )}
                                    </select>
                                </div>
                                {isAnyFilterActive && (
                                    <Button variant="secondary" size="sm" onClick={clearFilters} className="p-2 h-full" title="مسح الفلاتر">
                                        <XIcon className="w-4 h-4" />
                                        <span className="hidden sm:inline">مسح الفلاتر</span>
                                    </Button>
                                )}
                            </>
                        )}
                    </div>

                    {/* Collapsible Car Specs Search Panel */}
                    {(isCarSearchPanelOpen || isCarSearchActive) && (
                        <CarSpecsSearchPanel
                            carMakes={carMakes}
                            carModels={carModels}
                            selectedMake={carSearchMake}
                            selectedModel={carSearchModel}
                            selectedYear={carSearchYear}
                            startDate={carSearchStartDate}
                            endDate={carSearchEndDate}
                            onSelectMake={(make) => {
                                setCarSearchMake(make);
                                setCarSearchModel(null);
                            }}
                            onSelectModel={setCarSearchModel}
                            onSelectYear={setCarSearchYear}
                            onChangeStartDate={setCarSearchStartDate}
                            onChangeEndDate={setCarSearchEndDate}
                            onSubmitSearch={handleSubmitCarSearch}
                            onClearAll={clearCarSearch}
                            fetchCarModelsByMake={fetchCarModelsByMake}
                            searchCarMakes={searchCarMakes}
                            searchCarModels={searchCarModels}
                            isSearching={isCarSearching}
                            hasPendingChanges={hasCarSearchPendingChanges}
                            isSearchApplied={isCarSearchActive}
                        />
                    )}

                    {/* Search Active Status Banner */}
                    {isSearchActive && (
                        <div className="flex items-center justify-between bg-blue-50 dark:bg-blue-900/30 border border-blue-200 dark:border-blue-800 p-3 rounded-xl animate-fade-in shadow-sm">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-blue-600 text-white rounded-full shadow-lg shadow-blue-500/30 animate-pulse">
                                    {isCarSearchActive ? <CarIcon className="w-4 h-4" /> : <SearchIcon className="w-4 h-4" />}
                                </div>
                                <div>
                                    {isCarSearchActive && appliedCarSearch ? (
                                        <>
                                            <p className="text-sm font-bold text-blue-900 dark:text-blue-200 flex flex-wrap items-center gap-1.5">
                                                <span>بحث السيارة المخصص:</span>
                                                {appliedCarSearch.make && (
                                                    <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-800 text-blue-700 dark:text-blue-300 text-xs border border-blue-200 dark:border-blue-700">
                                                        {appliedCarSearch.make.name_en}{appliedCarSearch.make.name_ar ? ` (${appliedCarSearch.make.name_ar})` : ''}
                                                    </span>
                                                )}
                                                {appliedCarSearch.model && (
                                                    <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-800 text-blue-700 dark:text-blue-300 text-xs border border-blue-200 dark:border-blue-700">
                                                        {appliedCarSearch.model.name_en}{appliedCarSearch.model.name_ar ? ` (${appliedCarSearch.model.name_ar})` : ''}
                                                    </span>
                                                )}
                                                {appliedCarSearch.year && (
                                                    <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-800 text-blue-700 dark:text-blue-300 text-xs font-numeric border border-blue-200 dark:border-blue-700">
                                                        {appliedCarSearch.year}
                                                    </span>
                                                )}
                                                {appliedCarSearch.startDate && (
                                                    <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 text-xs font-numeric border border-emerald-200 dark:border-emerald-700">
                                                        من: {appliedCarSearch.startDate}
                                                    </span>
                                                )}
                                                {appliedCarSearch.endDate && (
                                                    <span className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 text-xs font-numeric border border-emerald-200 dark:border-emerald-700">
                                                        إلى: {appliedCarSearch.endDate}
                                                    </span>
                                                )}
                                            </p>
                                            <p className="text-[10px] text-blue-600/70 dark:text-blue-400/70 font-medium mt-0.5">
                                                يتم عرض الطلبات المطابقة مرتبة من الأقرب لليوم (50 نتيجة لكل دفعة — مرر للأسفل لتحميل المزيد).
                                            </p>
                                        </>
                                    ) : (
                                        <>
                                            <p className="text-sm font-bold text-blue-900 dark:text-blue-200">وضع البحث نشط حالياً</p>
                                            <p className="text-[10px] text-blue-600/70 dark:text-blue-400/70 font-medium">يتم عرض الطلبات التي تطابق معايير البحث فقط. اضغط على (X) للعودة.</p>
                                        </>
                                    )}
                                </div>
                            </div>
                            <div className="flex items-center gap-4">
                                <div className="flex flex-col items-center justify-center px-4 border-r-2 border-blue-200 dark:border-blue-800">
                                    <span className="text-[10px] font-bold text-blue-500/80 dark:text-blue-400/80 uppercase tracking-tighter">
                                        {isCarSearchActive ? 'النتائج المعروضة' : 'إجمالي النتائج'}
                                    </span>
                                    <span className="text-2xl font-black text-blue-700 dark:text-blue-300 leading-tight font-numeric">
                                        {isCarSearchActive
                                            ? (isCarSearching ? '...' : `${carSearchResults?.length ?? 0}${carSearchHasMore ? '+' : ''}`)
                                            : (searchedRequests ? searchedRequests.length : '...')}
                                    </span>
                                </div>
                                <button
                                    onClick={clearFilters}
                                    className="w-10 h-10 flex items-center justify-center bg-white dark:bg-slate-800 border-2 border-blue-200 dark:border-blue-700 text-blue-600 dark:text-blue-400 rounded-full hover:bg-red-50 hover:text-red-600 hover:border-red-200 dark:hover:bg-red-900/40 dark:hover:text-red-400 dark:hover:border-red-800 transition-all shadow-md group"
                                    title="مسح نتائج البحث"
                                >
                                    <XIcon className="w-6 h-6 group-hover:rotate-90 transition-transform" />
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {isFetchingDateRange && (
                <div className="text-center p-20 animate-pulse">
                    <div className="relative inline-block">
                        <RefreshCwIcon className="w-12 h-12 mx-auto animate-spin text-blue-500 mb-4" />
                        <div className="absolute top-0 right-0 w-3 h-3 bg-blue-400 rounded-full animate-ping"></div>
                    </div>
                    <p className="text-lg font-bold text-slate-700 dark:text-slate-200">جاري تحميل البيانات وتطبيق الفلاتر...</p>
                    <p className="text-sm text-slate-400 dark:text-slate-500 mt-2 font-medium">يرجى الانتظار للحصول على أحدث المعلومات</p>
                </div>
            )}

            {!isFetchingDateRange && !isMainSearchActive && authUser?.role !== 'receptionist' && can('view_waiting_requests') && (waitingPaymentRequests.length > 0 || waitingSearchTerm) && (
                <div className="mb-8 animate-fade-in">
                    {/* Refined Soft Purple Search Banner for Waiting for Payment Requests */}
                    <div className="mb-4 bg-purple-50/40 dark:bg-purple-950/20 border border-purple-200/60 dark:border-purple-800/40 rounded-2xl p-3.5 sm:p-4 shadow-xs relative overflow-hidden">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
                            <div className="flex items-center gap-2.5">
                                <span className="p-2 rounded-xl bg-purple-100 dark:bg-purple-900/50 text-purple-600 dark:text-purple-300 flex-shrink-0">
                                    <CalendarClockIcon className="w-5 h-5" />
                                </span>
                                <div>
                                    <div className="flex items-center gap-2">
                                        <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100">
                                            البحث في طلبات بانتظار الدفع
                                        </h3>
                                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-purple-100 text-purple-700 dark:bg-purple-900/60 dark:text-purple-200 border border-purple-200/80 dark:border-purple-800/60">
                                            {waitingPaymentRequests.length} {waitingPaymentRequests.length === 1 ? 'طلب معلق' : 'طلبات معلقة'}
                                        </span>
                                    </div>
                                    <p className="text-[11px] text-slate-500 dark:text-slate-400 font-normal">
                                        حقل مخصص للبحث الحصري داخل قائمة الانتظار بانتظار التحصيل
                                    </p>
                                </div>
                            </div>
                            {waitingSearchTerm && (
                                <button
                                    onClick={() => setWaitingSearchTerm('')}
                                    className="self-start sm:self-center px-2.5 py-1 text-xs font-medium text-purple-700 hover:text-purple-900 dark:text-purple-300 dark:hover:text-purple-100 bg-purple-100/70 hover:bg-purple-200/80 dark:bg-purple-900/40 dark:hover:bg-purple-900/70 rounded-lg transition-colors flex items-center gap-1.5"
                                    title="مسح البحث في قائمة الانتظار"
                                >
                                    <XIcon className="w-3.5 h-3.5" />
                                    <span>مسح البحث المعلق</span>
                                </button>
                            )}
                        </div>
                        <div className="relative">
                            <span className="absolute inset-y-0 left-0 flex items-center pl-3.5 pointer-events-none text-purple-400 dark:text-purple-400">
                                <SearchIcon className="h-4 w-4" />
                            </span>
                            <input
                                id="waiting-requests-search"
                                name="waiting-requests-search"
                                type="text"
                                placeholder="🔍 ابحث برقم الطلب المعلق في قائمة بانتظار الدفع..."
                                value={waitingSearchTerm}
                                onChange={(e) => setWaitingSearchTerm(e.target.value)}
                                className="w-full pl-10 pr-4 py-2 rounded-xl border border-purple-200 dark:border-purple-800/60 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 text-sm font-normal focus:outline-none focus:border-purple-400 dark:focus:border-purple-500 focus:ring-2 focus:ring-purple-200/50 dark:focus:ring-purple-900/30 transition-all shadow-xs"
                            />
                        </div>
                    </div>
                    <RequestTable
                        requests={waitingPaymentRequests}
                        clients={clients}
                        cars={cars}
                        carMakes={carMakes}
                        carModels={carModels}
                        inspectionTypes={inspectionTypes}
                        employees={employees}
                        title="طلبات بانتظار الدفع"
                        onOpenUpdateModal={handleOpenUpdateModal}
                        plateDisplayLanguage={plateDisplayLanguage}
                        setPlateDisplayLanguage={setPlateDisplayLanguage}
                        disableAutoSortRequests={disableAutoSortRequests}
                        onToggleAutoSort={handleToggleAutoSort}
                        isRefreshing={isRefreshing}
                        isLive={true}
                        onHistoryClick={handleOpenHistoryModal}
                        carsWithHistory={combinedCarsWithHistory}
                        onProcessPayment={can('process_payment') ? handleProcessPaymentClick : undefined}
                        onResendWhatsApp={handleResendWhatsApp}
                        onDeleteSuccess={handleDeleteSuccess} // Callback for immediate update
                        onRefresh={fetchRequests}
                    />
                </div>
            )}

            {!isFetchingDateRange && (
                <>
                    <RequestTable
                        requests={paginatedDataToDisplay}
                        clients={clients}
                        cars={cars}
                        carMakes={carMakes}
                        carModels={carModels}
                        inspectionTypes={inspectionTypes}
                        employees={employees}
                        title={
                            isCarSearchActive
                                ? "نتائج البحث المخصص للسيارة"
                                : searchedRequests
                                ? "نتائج البحث"
                                : (dateFilter !== 'all' ? `الطلبات (${dateFilter === 'today' ? 'اليوم' : dateFilter === 'yesterday' ? 'أمس' : 'المحددة'})` : "قائمة الطلبات النشطة")
                        }
                        onOpenUpdateModal={handleOpenUpdateModal}
                        plateDisplayLanguage={plateDisplayLanguage}
                        setPlateDisplayLanguage={setPlateDisplayLanguage}
                        disableAutoSortRequests={isCarSearchActive ? true : disableAutoSortRequests}
                        onToggleAutoSort={isCarSearchActive ? undefined : handleToggleAutoSort}
                        isRefreshing={isRefreshing}
                        isLive={true}
                        onRowClick={handleRowClick}
                        onHistoryClick={handleOpenHistoryModal}
                        carsWithHistory={combinedCarsWithHistory}
                        onDeleteSuccess={handleDeleteSuccess} // Callback for immediate update
                        onRefresh={fetchRequests}
                        isLoading={(isCarSearchActive ? isCarSearching : isSearching) || isFetchingDateRange}
                        onLoadMore={isCarSearchActive ? handleLoadMoreCarSearch : handleLoadMore}
                        hasMore={isCarSearchActive ? carSearchHasMore : (isLoadMoreVisible || displayLimit < dataToDisplay.length)}
                        isLoadingMore={isCarSearchActive ? isLoadingMoreCarSearch : (isLoadingMore || isPaginatingLocal)}
                        searchTokens={searchedRequests ? (requestNumberQuery || comprehensiveQuery).toLowerCase().split(/\s+/).filter(t => t.length > 0) : undefined}
                        highlightedRequestId={selectedRequestId}
                        triggerHighlight={triggerHighlight}
                        paymentFilter={paymentFilter}
                        setPaymentFilter={setPaymentFilter}
                        availablePaymentTypes={[PaymentType.Cash, PaymentType.Card, PaymentType.Transfer, PaymentType.Unpaid, PaymentType.Split]}
                    />
                </>
            )}

            {isModalOpen && (
                <Modal isOpen={isModalOpen} onClose={() => { setIsModalOpen(false); setPrefilledReservation(null); }} title={isCustomDateMode ? "إنشاء طلب جديد بتاريخ مخصص" : "إنشاء طلب جديد"} size="5xl">
                    <NewRequestForm
                        clients={clients}
                        carMakes={carMakes}
                        carModels={carModels}
                        inspectionTypes={inspectionTypes}
                        brokers={brokers}
                        onCancel={() => { setIsModalOpen(false); setPrefilledReservation(null); }}
                        onSuccess={handleSuccess}
                        initialReservationData={prefilledReservation || undefined}
                        forceCustomDate={isCustomDateMode}
                    />
                </Modal>
            )}

            {selectedNote && (
                <Modal isOpen={!!selectedNote} onClose={() => setSelectedNote(null)} title="تفاصيل الملاحظة" size="md">
                    <div className="p-4 bg-slate-50 dark:bg-slate-900/50 rounded-lg border dark:border-slate-700 max-h-[60vh] overflow-y-auto">
                        <p className="text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap break-words">
                            {selectedNote}
                        </p>
                    </div>
                    <div className="mt-6 flex justify-end">
                        <Button onClick={() => setSelectedNote(null)}>إغلاق</Button>
                    </div>
                </Modal>
            )}

            {isExportModalOpen && (
                <ExportRequestsModal
                    isOpen={isExportModalOpen}
                    onClose={() => setIsExportModalOpen(false)}
                />
            )}

            {isImportModalOpen && (
                <ImportRequestsModal
                    isOpen={isImportModalOpen}
                    onClose={() => setIsImportModalOpen(false)}
                />
            )}

            <Modal isOpen={isProcessingModalOpen} onClose={() => {}} title="" size="sm" hideCloseButton>
                <div className="flex flex-col items-center justify-center p-8 space-y-4">
                    <RefreshCwIcon className="w-12 h-12 text-blue-500 animate-spin" />
                    <p className="text-lg font-semibold text-slate-700 dark:text-slate-200">جاري إنشاء الطلب...</p>
                </div>
            </Modal>

            {isUpdateModalOpen && requestToUpdate && (
                <Modal isOpen={isUpdateModalOpen} onClose={() => setIsUpdateModalOpen(false)} title={`تحديث الطلب #${requestToUpdate.request_number}`} size="5xl">
                    <NewRequestForm
                        initialData={requestToUpdate}
                        clients={clients}
                        carMakes={carMakes}
                        carModels={carModels}
                        inspectionTypes={inspectionTypes}
                        brokers={brokers}
                        onCancel={() => setIsUpdateModalOpen(false)}
                        onSuccess={() => setIsUpdateModalOpen(false)}
                    />
                </Modal>
            )}

            <Modal isOpen={isPaymentModalOpen} onClose={() => !isSubmittingPayment && setIsPaymentModalOpen(false)} title="تحصيل المبلغ وتفعيل الطلب" size="md">
                <div className="space-y-4">
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                        سيتم تحويل حالة الطلب <strong>{(paymentRequest as any)?._isPending ? paymentRequest?.request_number : `#${paymentRequest?.request_number}`}</strong> إلى "جديد" وسيتمكن الفنيون من رؤيته.
                    </p>

                    <div className="space-y-2 text-sm bg-slate-50 dark:bg-slate-700/50 p-3 rounded-lg border dark:border-slate-600">
                        <div className="flex justify-between items-center">
                            <span className="text-slate-500 dark:text-slate-400">وقت حجز الطلب المعلق:</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {paymentRequest ? `${new Date(paymentRequest.created_at).toLocaleDateString('en-GB')} ${new Date(paymentRequest.created_at).toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' })}` : ''}
                            </span>
                        </div>
                        <div className="flex justify-between items-center">
                            <span className="text-slate-500 dark:text-slate-400">تم الإنشاء بواسطة:</span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {creatorEmployee?.name || 'غير معروف'}
                            </span>
                        </div>
                        {authUser?.name && authUser?.id !== paymentRequest?.employee_id && (
                            <div className="flex justify-between items-center">
                                <span className="text-slate-500 dark:text-slate-400">المحصل الحالي:</span>
                                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                                    {authUser.name}
                                </span>
                            </div>
                        )}
                        <div className="flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 font-medium bg-blue-50 dark:bg-blue-900/20 p-2 rounded-lg">
                            <span>⏱️ سيتم تحديث وقت الطلب إلى وقت التحصيل الفعلي فور التأكيد</span>
                        </div>
                    </div>

                    {/* CUSTOMER & PRICE SECTION */}
                    <div className="p-3.5 bg-slate-50 dark:bg-slate-800/70 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
                        <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                            <span>📋</span>
                            <span>بيانات العميل والمبلغ المطلوب:</span>
                        </h4>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {/* 1. Phone number (Always open and directly editable) */}
                            <div>
                                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                                    رقم هاتف العميل
                                </label>
                                <SmartPhoneInput
                                    value={editableClientPhone}
                                    onChange={(val) => {
                                        setEditableClientPhone(val);
                                        const digits = val.replace(/\D/g, '');
                                        if (digits.length >= 8) {
                                            const searchPart = digits.slice(-8);
                                            const localMatch = clients.find(c => !c.is_system_default && c.phone && c.phone.replace(/\D/g, '').endsWith(searchPart));
                                            if (localMatch) {
                                                setMatchedDbClient(localMatch);
                                                setSelectedPaymentClientId(localMatch.id);
                                                setEditableClientName(prev => {
                                                    if (!prev || prev.trim() === '' || prev.trim() === 'عميل' || prev.trim() === 'عميل عام') {
                                                        return localMatch.name;
                                                    }
                                                    return prev;
                                                });
                                            }
                                        } else {
                                            setMatchedDbClient(null);
                                            setSelectedPaymentClientId(null);
                                        }
                                    }}
                                    disabled={isSubmittingPayment}
                                    autoFocus={false}
                                    size="sm"
                                    className="w-full !h-[42px] font-mono"
                                />
                            </div>

                            {/* 2. Client Name */}
                            <div>
                                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                                    اسم العميل
                                </label>
                                <input
                                    type="text"
                                    value={editableClientName}
                                    disabled={isSubmittingPayment}
                                    onChange={(e) => setEditableClientName(e.target.value)}
                                    placeholder="اسم العميل"
                                    className="w-full p-2.5 text-sm font-semibold border rounded-xl bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-600 focus:ring-2 focus:ring-blue-500"
                                />
                            </div>
                        </div>

                        {/* Hint indicating if client is already registered or new */}
                        {isSearchingClient ? (
                            <div className="flex items-center gap-2 p-2.5 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/50 rounded-xl text-xs text-blue-700 dark:text-blue-300 animate-pulse">
                                <RefreshCwIcon className="w-3.5 h-3.5 animate-spin" />
                                <span>جاري البحث في قاعدة البيانات عن العميل...</span>
                            </div>
                        ) : activeMatchedClient ? (
                            <div className="flex items-center justify-between p-2.5 bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/50 rounded-xl text-xs text-emerald-800 dark:text-emerald-300 animate-fade-in">
                                <div className="flex items-center gap-2">
                                    <span className="text-sm">✅</span>
                                    <div>
                                        <span className="font-bold">العميل مسجل لدينا مسبقاً: </span>
                                        <span className="font-semibold underline decoration-emerald-500/50 underline-offset-2">{activeMatchedClient.name}</span>
                                    </div>
                                </div>
                                {editableClientName !== activeMatchedClient.name && (
                                    <button
                                        type="button"
                                        onClick={() => setEditableClientName(activeMatchedClient.name)}
                                        className="px-2.5 py-1 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold shadow-sm transition-all flex items-center gap-1"
                                    >
                                        استخدام الاسم المسجل
                                    </button>
                                )}
                            </div>
                        ) : editableClientPhone.replace(/\D/g, '').length >= 8 ? (
                            <div className="flex items-center gap-2 p-2 bg-slate-100 dark:bg-slate-700/50 border border-slate-200 dark:border-slate-600 rounded-xl text-xs text-slate-600 dark:text-slate-300">
                                <span>✨</span>
                                <span>عميل جديد — سيتم ربطه وحفظه بالطلب تلقائياً.</span>
                            </div>
                        ) : null}

                        <div>
                            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">المبلغ المطلوب (ريال)</label>
                            <input
                                type="number"
                                value={editablePrice || ''}
                                disabled={isSubmittingPayment}
                                onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value));
                                    setEditablePrice(val);
                                    if (paymentMethod === PaymentType.Split) {
                                        setSplitCardAmount(Math.max(0, val - splitCashAmount));
                                    }
                                }}
                                placeholder="المبلغ"
                                className="w-full p-2.5 text-base font-bold text-green-700 dark:text-green-400 border rounded-xl bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 focus:ring-2 focus:ring-green-500"
                            />
                        </div>
                    </div>

                    <div>
                        <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                            طريقة الدفع <span className="text-red-500">*</span>
                        </label>
                        <select
                            value={paymentMethod}
                            disabled={isSubmittingPayment}
                            onChange={(e) => {
                                const newMethod = e.target.value as PaymentType | '';
                                setPaymentMethod(newMethod);
                                setPaymentError(null);
                                if (newMethod === PaymentType.Split) {
                                    setSplitCashAmount(0);
                                    setSplitCardAmount(editablePrice);
                                }
                            }}
                            className={`w-full p-2.5 border rounded-lg bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 ${
                                paymentError ? 'border-red-500 ring-1 ring-red-500' : 'border-slate-300 dark:border-slate-600'
                            }`}
                        >
                            <option value="" disabled>-- اختر طريقة تحصيل المبلغ (إلزامي) --</option>
                            <option value={PaymentType.Cash}>نقدي</option>
                            <option value={PaymentType.Card}>بطاقة</option>
                            <option value={PaymentType.Transfer}>تحويل بنكي</option>
                            <option value={PaymentType.Split}>نقدي - بطاقة</option>
                            <option value={PaymentType.Unpaid}>غير مدفوع (آجل)</option>
                        </select>
                        {paymentError && (
                            <p className="text-xs text-red-500 mt-1 font-medium">{paymentError}</p>
                        )}
                    </div>

                    {paymentMethod === PaymentType.Split && (
                        <div className="grid grid-cols-2 gap-4 p-3 bg-slate-50 dark:bg-slate-700/50 rounded-lg border border-slate-200 dark:border-slate-600 animate-fade-in">
                            <div>
                                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">نقدي</label>
                                <input
                                    type="number"
                                    value={splitCashAmount}
                                    disabled={isSubmittingPayment}
                                    onChange={handleSplitCashChange}
                                    className="w-full p-2 text-sm border rounded dark:bg-slate-800 dark:border-slate-600"
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">بطاقة (تلقائي)</label>
                                <input
                                    type="number"
                                    value={splitCardAmount}
                                    readOnly
                                    className="w-full p-2 text-sm border rounded bg-slate-100 dark:bg-slate-600 dark:border-slate-500 text-slate-500 cursor-not-allowed"
                                />
                            </div>
                        </div>
                    )}

                    {paymentMethod !== PaymentType.Unpaid && whatsappApiStatus === 'connected' && (
                        <div className="pt-2 border-t dark:border-slate-700">
                            <label className="flex items-center gap-2 cursor-pointer p-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
                                <input
                                    type="checkbox"
                                    checked={sendWhatsAppStartNotify}
                                    disabled={isSubmittingPayment}
                                    onChange={(e) => setSendWhatsAppStartNotify(e.target.checked)}
                                    className="w-4 h-4 text-green-500 border-slate-300 rounded focus:ring-green-500"
                                />
                                <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                                    إرسال إشعار للعميل عبر واتساب (بدء الفحص)
                                </span>
                            </label>
                        </div>
                    )}
                </div>
                <div className="flex justify-end gap-2 pt-4 mt-2 border-t dark:border-slate-700">
                    <Button variant="secondary" onClick={() => setIsPaymentModalOpen(false)} disabled={isSubmittingPayment}>إلغاء</Button>
                    <Button 
                        onClick={confirmPayment} 
                        disabled={!paymentMethod || isSubmittingPayment}
                        leftIcon={isSubmittingPayment ? <RefreshCwIcon className="w-4 h-4 animate-spin" /> : undefined}
                    >
                        {isSubmittingPayment ? 'جاري التحصيل...' : 'تأكيد الاستلام'}
                    </Button>
                </div>
            </Modal>

            <Modal isOpen={!!historyModalCar} onClose={() => setHistoryModalCar(null)} title={`سجل الفحص لـ ${historyModalCar?.carName}`} size="2xl">
                {isLoadingHistory ? (
                    <div className="flex justify-center items-center p-8">
                        <RefreshCwIcon className="w-8 h-8 animate-spin text-blue-500" />
                    </div>
                ) : (
                    <div className="space-y-3">
                        <div className="flex flex-col sm:flex-row justify-between items-center gap-3 mb-4 pb-3 border-b dark:border-slate-700">
                            <p className="text-sm text-slate-500 dark:text-slate-400">
                                تم العثور على {carHistoryRequests.length} سجلات سابقة لهذه السيارة
                            </p>
                            <Button 
                                size="sm" 
                                variant="primary" 
                                onClick={() => {
                                    const car = cars.find(c => c.id === historyModalCar?.carId);
                                    const searchTerm = car?.plate_number || car?.plate_number_en || historyModalCar?.carName || '';
                                    const url = new URL(window.location.href);
                                    url.searchParams.set('page', 'requests');
                                    url.searchParams.set('search', searchTerm);
                                    window.open(url.toString(), '_blank');
                                }}
                                className="w-full sm:w-auto"
                            >
                                <div className="flex items-center gap-2">
                                    <SearchIcon className="w-4 h-4" />
                                    <span>البحث في جميع السجلات</span>
                                </div>
                            </Button>
                        </div>
                        
                        <div className="space-y-3 max-h-[50vh] overflow-y-auto pr-1">
                            {carHistoryRequests.map(req => (
                                <div key={req.id} className="bg-slate-100 dark:bg-slate-700/50 p-3 rounded-lg flex justify-between items-center">
                                    <div>
                                        <p className="font-bold text-slate-800 dark:text-slate-200">#{req.request_number}</p>
                                        <div className="flex flex-col gap-0.5 mt-1">
                                            <p className="text-xs text-slate-500 dark:text-slate-400">
                                                {(() => {
                                                    const rd = new Date(req.created_at);
                                                    const bd = new Date(rd);
                                                    if (bd.getHours() < 4) bd.setDate(bd.getDate() - 1);
                                                    return bd.toLocaleDateString('en-GB');
                                                })()} - {req.status}
                                            </p>
                                            <p className="text-[10px] font-bold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 px-1.5 py-0.5 rounded w-fit">
                                                {timeAgo(req.created_at)}
                                            </p>
                                        </div>
                                    </div>
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => {
                                            setSelectedRequestId(req.id);
                                            setPage('print-report');
                                            setHistoryModalCar(null);
                                        }}
                                    >
                                        عرض التقرير
                                    </Button>
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </Modal>

            <InAppScannerModal
                isOpen={isScannerOpen}
                onClose={() => setIsScannerOpen(false)}
                onScanSuccess={handleScanSuccess}
            />

        </div>
    );
};

export default Requests;
