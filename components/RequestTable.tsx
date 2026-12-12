
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { supabase } from '../lib/supabaseClient';
import { InspectionRequest, RequestStatus, Client, Car, CarMake, CarModel, InspectionType, Employee, PaymentType, PendingClientNameSuggestion } from '../types';
import { useAppContext } from '../context/AppContext';
import EditIcon from './icons/EditIcon';
import TrashIcon from './icons/TrashIcon';
import PrinterIcon from './icons/PrinterIcon';
import RefreshCwIcon from './icons/RefreshCwIcon';
import FileTextIcon from './icons/FileTextIcon';
import UndoIcon from './icons/UndoIcon';
import CheckCircleIcon from './icons/CheckCircleIcon';
import SparklesIcon from './icons/SparklesIcon';
import AlertTriangleIcon from './icons/AlertTriangleIcon';
import HistoryIcon from './icons/HistoryIcon';
import DollarSignIcon from './icons/DollarSignIcon';
import WhatsappIcon from './icons/WhatsappIcon';
import InfoIcon from './icons/InfoIcon';
import Modal from './Modal';
import SearchIcon from './icons/SearchIcon';
import UserCheckIcon from './icons/UserCheckIcon';
import ChevronDownIcon from './icons/ChevronDownIcon';
import XIcon from './icons/XIcon';
import UserXIcon from './icons/UserXIcon';
import UserCircleIcon from './icons/UserCircleIcon';
import ClientHistoryModal from './ClientHistoryModal';
import SmartPhoneInput from './SmartPhoneInput';
import { arabicToEnglishNumerals, cleanSaudiPhoneNumber, getPlateSearchVariations, resolveRequestClientName } from '../lib/utils';
import { Banknote, CreditCard, ArrowRightLeft, Clock } from 'lucide-react';

const MAX_HISTORY_CACHE_ENTRIES = 1000;
const clientHistoryCache = new Map<string, boolean>();
const pendingClientChecks = new Map<string, Promise<boolean>>();
const carHistoryCache = new Map<string, boolean>();
const pendingCarChecks = new Map<string, Promise<boolean>>();
const knownTableRequestIds = new Set<string>();
let globalHistoryCacheVersion = 0;
const historyVersionListeners = new Set<() => void>();

const bumpHistoryCacheVersion = () => {
    globalHistoryCacheVersion += 1;
    historyVersionListeners.forEach(listener => listener());
};

const setBoundedCache = (cache: Map<string, boolean>, key: string, value: boolean) => {
    if (cache.size >= MAX_HISTORY_CACHE_ENTRIES && !cache.has(key)) {
        const firstKey = cache.keys().next().value;
        if (firstKey !== undefined) {
            cache.delete(firstKey);
        }
    }
    cache.set(key, value);
};

const invalidateHistoryCachesForRequest = (req: InspectionRequest, allCars: Car[]) => {
    let didInvalidate = false;

    if (req.client_id && clientHistoryCache.has(req.client_id)) {
        clientHistoryCache.delete(req.client_id);
        didInvalidate = true;
    }

    const reqCar = allCars.find(c => c.id === req.car_id);
    const carTokens = [
        req.car_id,
        reqCar?.plate_number?.replace(/\s/g, ''),
        reqCar?.plate_number_en?.replace(/\s/g, ''),
        reqCar?.vin?.replace(/\s/g, ''),
        req.car_snapshot?.plate_number?.replace(/\s/g, ''),
        req.car_snapshot?.plate_number_en?.replace(/\s/g, ''),
        req.car_snapshot?.vin?.replace(/\s/g, '')
    ].filter((t): t is string => Boolean(t));

    if (carTokens.length > 0) {
        for (const key of Array.from(carHistoryCache.keys())) {
            const keyParts = key.split('|').filter(Boolean);
            if (carTokens.some(token => keyParts.includes(token))) {
                carHistoryCache.delete(key);
                didInvalidate = true;
            }
        }
    }

    return didInvalidate;
};

const SmartRowWrapper: React.FC<{
    request: InspectionRequest;
    client: Client | undefined;
    car: Car | undefined;
    initialHasClientHistory: boolean;
    initialHasCarHistory: boolean;
    cacheVersion: number;
    children: (hasClientHistory: boolean, hasCarHistory: boolean) => React.ReactNode;
}> = ({ request, client, car, initialHasClientHistory, initialHasCarHistory, cacheVersion, children }) => {
    const clientId = request.client_id || '';
    const isSystemDefault = Boolean(client?.is_system_default);
    const targetCarId = car?.id || request.car_id || '';
    const plate = (car?.plate_number || request.car_snapshot?.plate_number || '').trim();
    const plateEn = (car?.plate_number_en || request.car_snapshot?.plate_number_en || '').trim();
    const vin = (car?.vin || request.car_snapshot?.vin || '').trim();
    const carCacheKey = [
        targetCarId,
        plate.replace(/\s/g, ''),
        plateEn.replace(/\s/g, ''),
        vin.replace(/\s/g, '')
    ].join('|');

    const [dynamicClientHistory, setDynamicClientHistory] = useState<boolean | null>(() => {
        if (initialHasClientHistory) return true;
        if (clientId && clientHistoryCache.has(clientId)) return clientHistoryCache.get(clientId)!;
        return null;
    });
    const [dynamicCarHistory, setDynamicCarHistory] = useState<boolean | null>(() => {
        if (initialHasCarHistory) return true;
        if (carCacheKey !== '|||' && carHistoryCache.has(carCacheKey)) return carHistoryCache.get(carCacheKey)!;
        return null;
    });

    useEffect(() => {
        let isMounted = true;

        const checkClient = async () => {
            if (initialHasClientHistory) {
                if (clientId) setBoundedCache(clientHistoryCache, clientId, true);
                if (isMounted) setDynamicClientHistory(true);
                return;
            }
            if (isSystemDefault || !clientId) return;

            if (clientHistoryCache.has(clientId)) {
                const cached = clientHistoryCache.get(clientId)!;
                if (isMounted) setDynamicClientHistory(cached);
                return;
            }

            try {
                let checkPromise = pendingClientChecks.get(clientId);
                if (!checkPromise) {
                    checkPromise = (async () => {
                        try {
                            const { count, error } = await supabase
                                .from('inspection_requests')
                                .select('id', { count: 'exact', head: true })
                                .eq('client_id', clientId);

                            if (error) return false;
                            const hasMoreThanOne = Boolean(count && count > 1);
                            setBoundedCache(clientHistoryCache, clientId, hasMoreThanOne);
                            return hasMoreThanOne;
                        } finally {
                            pendingClientChecks.delete(clientId);
                        }
                    })();
                    pendingClientChecks.set(clientId, checkPromise);
                }

                const result = await checkPromise;
                if (isMounted) {
                    setDynamicClientHistory(result);
                }
            } catch (e) {}
        };

        const checkCar = async () => {
            if (initialHasCarHistory) {
                if (carCacheKey !== '|||') setBoundedCache(carHistoryCache, carCacheKey, true);
                if (isMounted) setDynamicCarHistory(true);
                return;
            }
            if (carCacheKey === '|||') return;

            if (carHistoryCache.has(carCacheKey)) {
                const cached = carHistoryCache.get(carCacheKey)!;
                if (isMounted) setDynamicCarHistory(cached);
                return;
            }

            try {
                let checkPromise = pendingCarChecks.get(carCacheKey);
                if (!checkPromise) {
                    checkPromise = (async () => {
                        try {
                            const hasValidPlate = Boolean(plate && plate !== 'بدون لوحة' && plate.length > 1);
                            const hasValidPlateEn = Boolean(plateEn && plateEn !== 'بدون لوحة' && plateEn.length > 1);
                            const hasValidVin = Boolean(vin && vin.length > 3);

                            let matchingCarIds: string[] = targetCarId ? [targetCarId] : [];
                            let queryFailed = false;

                            // 1. If plate is present, search for matching cars via exact plate variations
                            if (hasValidPlate || hasValidPlateEn) {
                                const rawP = hasValidPlate ? plate : plateEn;
                                const variations = getPlateSearchVariations(rawP);
                                if (variations.length > 0) {
                                    const orFilters = variations.flatMap(v => {
                                        const safeVal = v.replace(/"/g, '');
                                        return [`plate_number.eq."${safeVal}"`, `plate_number_en.eq."${safeVal}"`];
                                    });
                                    const { data: carsFound, error: carsFoundErr } = await supabase
                                        .from('cars')
                                        .select('id')
                                        .or(orFilters.join(','));
                                    if (carsFoundErr) {
                                        queryFailed = true;
                                    } else if (carsFound && carsFound.length > 0) {
                                        matchingCarIds = Array.from(new Set([...matchingCarIds, ...carsFound.map(c => c.id)]));
                                    }
                                }
                            }

                            // 2. If VIN is present, search for matching cars via VIN
                            if (hasValidVin) {
                                const cleanVin = vin.replace(/\s/g, '');
                                const { data: vinCars, error: vinErr } = await supabase
                                    .from('cars')
                                    .select('id')
                                    .ilike('vin', `%${cleanVin}%`);
                                if (vinErr) {
                                    queryFailed = true;
                                } else if (vinCars && vinCars.length > 0) {
                                    matchingCarIds = Array.from(new Set([...matchingCarIds, ...vinCars.map(c => c.id)]));
                                }
                            }

                            // 3. Count total inspection requests for all matched car IDs
                            let hasMoreThanOne = false;
                            if (matchingCarIds.length > 0) {
                                const { count, error } = await supabase
                                    .from('inspection_requests')
                                    .select('id', { count: 'exact', head: true })
                                    .in('car_id', matchingCarIds);

                                if (error) {
                                    queryFailed = true;
                                } else if (count && count > 1) {
                                    hasMoreThanOne = true;
                                }
                            }

                            if (!queryFailed) {
                                setBoundedCache(carHistoryCache, carCacheKey, hasMoreThanOne);
                            }
                            return hasMoreThanOne;
                        } finally {
                            pendingCarChecks.delete(carCacheKey);
                        }
                    })();
                    pendingCarChecks.set(carCacheKey, checkPromise);
                }

                const result = await checkPromise;
                if (isMounted) {
                    setDynamicCarHistory(result);
                }
            } catch (e) {}
        };

        checkClient();
        checkCar();

        return () => {
            isMounted = false;
        };
    }, [clientId, isSystemDefault, initialHasClientHistory, targetCarId, plate, plateEn, vin, carCacheKey, initialHasCarHistory, cacheVersion]);

    const finalClientHistory = dynamicClientHistory !== null ? dynamicClientHistory : initialHasClientHistory;
    const finalCarHistory = dynamicCarHistory !== null ? dynamicCarHistory : initialHasCarHistory;

    return <>{children(finalClientHistory, finalCarHistory)}</>;
};

interface RequestTableProps {
  requests: InspectionRequest[];
  clients: Client[];
  cars: Car[];
  carMakes: CarMake[];
  carModels: CarModel[];
  inspectionTypes: InspectionType[];
  employees: Employee[];
  title: string;
  onOpenUpdateModal?: (request: InspectionRequest) => void;
  plateDisplayLanguage?: 'ar' | 'en';
  setPlateDisplayLanguage?: React.Dispatch<React.SetStateAction<'ar' | 'en'>>;
  disableAutoSortRequests?: boolean;
  onToggleAutoSort?: (disabled: boolean) => void;
  isRefreshing?: boolean;
  isLive?: boolean;
  onRowClick?: (requestId: string) => void;
  onHistoryClick?: (event: React.MouseEvent, carId: string, carName: string) => void;
  carsWithHistory?: Set<string>;
  onProcessPayment?: (request: InspectionRequest) => void;
  onResendWhatsApp?: (request: InspectionRequest) => void;
  onDeleteSuccess?: (requestId: string) => void;
  onRefresh?: () => void;
  isLoading?: boolean;
  onLoadMore?: () => void;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  searchTokens?: string[];
  highlightedRequestId?: string | null;
  triggerHighlight?: (id: string) => void;
  paymentFilter?: PaymentType | 'الكل';
  setPaymentFilter?: (filter: PaymentType | 'الكل') => void;
  availablePaymentTypes?: PaymentType[];
}

const HighlightText: React.FC<{ text: string | number | undefined | null, tokens?: string[] }> = ({ text, tokens }) => {
    if (text === undefined || text === null) return <></>;
    const str = String(text);
    if (!tokens || tokens.length === 0) return <>{str}</>;

    // Create a regex that matches any of the tokens, case-insensitive
    const escapedTokens = tokens.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const regex = new RegExp(`(${escapedTokens.join('|')})`, 'gi');
    
    const parts = str.split(regex);
    
    return (
        <>
            {parts.map((part, i) => 
                // When splitting with a single capturing group, odd indices are the matches
                i % 2 === 1 ? (
                    <mark key={i} className="bg-yellow-300 dark:bg-yellow-600/60 text-black dark:text-white rounded-sm px-0.5">
                        {part}
                    </mark>
                ) : (
                    <span key={i}>{part}</span>
                )
            )}
        </>
    );
};

const StatusBadge: React.FC<{ status: RequestStatus }> = ({ status }) => {
    switch (status) {
        case RequestStatus.COMPLETE:
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-500/30 whitespace-nowrap transition-colors hover:bg-emerald-200 dark:hover:bg-emerald-500/30">
                    <CheckCircleIcon className="w-3.5 h-3.5" />
                    <span>{status}</span>
                </span>
            );
        case RequestStatus.IN_PROGRESS:
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400 border border-amber-200 dark:border-amber-500/30 whitespace-nowrap ring-2 ring-amber-400/20 ring-offset-1 dark:ring-offset-slate-800">
                    <RefreshCwIcon className="w-3.5 h-3.5 animate-spin" />
                    <span>{status}</span>
                </span>
            );
        case RequestStatus.NEW:
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-400 border border-blue-200 dark:border-blue-500/30 whitespace-nowrap">
                    <SparklesIcon className="w-3.5 h-3.5 animate-pulse" />
                    <span>{status}</span>
                </span>
            );
        case RequestStatus.WAITING_PAYMENT:
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-purple-100 text-purple-700 dark:bg-purple-500/20 dark:text-purple-400 border border-purple-200 dark:border-purple-500/30 whitespace-nowrap shadow-[0_0_10px_rgba(168,85,247,0.3)]">
                    <DollarSignIcon className="w-3.5 h-3.5 animate-bounce" />
                    <span>{status}</span>
                </span>
            );
        default:
            return (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-700 dark:bg-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-600 whitespace-nowrap">
                    <span>{status}</span>
                </span>
            );
    }
};

const getTypeGlowColor = (name: string) => {
    if (!name || name === 'غير معروف') {
        return "text-slate-600 dark:text-slate-400";
    }
    const colors = [
        "text-blue-600 dark:text-blue-400 drop-shadow-[0_0_6px_rgba(37,99,235,0.6)] dark:drop-shadow-[0_0_6px_rgba(96,165,250,0.8)]",
        "text-emerald-600 dark:text-emerald-400 drop-shadow-[0_0_6px_rgba(5,150,105,0.6)] dark:drop-shadow-[0_0_6px_rgba(52,211,153,0.8)]",
        "text-violet-600 dark:text-violet-400 drop-shadow-[0_0_6px_rgba(124,58,237,0.6)] dark:drop-shadow-[0_0_6px_rgba(167,139,250,0.8)]",
        "text-amber-500 dark:text-amber-400 drop-shadow-[0_0_6px_rgba(217,119,6,0.6)] dark:drop-shadow-[0_0_6px_rgba(251,191,36,0.8)]",
        "text-pink-600 dark:text-pink-400 drop-shadow-[0_0_6px_rgba(219,39,119,0.6)] dark:drop-shadow-[0_0_6px_rgba(244,114,182,0.8)]",
        "text-cyan-600 dark:text-cyan-400 drop-shadow-[0_0_6px_rgba(8,145,178,0.6)] dark:drop-shadow-[0_0_6px_rgba(34,211,238,0.8)]",
        "text-rose-600 dark:text-rose-400 drop-shadow-[0_0_6px_rgba(225,29,72,0.6)] dark:drop-shadow-[0_0_6px_rgba(251,113,133,0.8)]",
        "text-fuchsia-600 dark:text-fuchsia-400 drop-shadow-[0_0_6px_rgba(192,38,211,0.6)] dark:drop-shadow-[0_0_6px_rgba(232,121,249,0.8)]"
    ];
    let hash = 0;
    for (let i = 0; i < name.length; i++) {
        hash = name.charCodeAt(i) + ((hash << 5) - hash);
    }
    return colors[Math.abs(hash) % colors.length];
};

const RequestTable: React.FC<RequestTableProps> = React.memo(({ 
  requests, clients, cars, carMakes, carModels, inspectionTypes, employees,
  title, onOpenUpdateModal, plateDisplayLanguage = 'ar', setPlateDisplayLanguage, disableAutoSortRequests, onToggleAutoSort, isRefreshing, isLive,
  onRowClick, onHistoryClick, carsWithHistory, onProcessPayment, onResendWhatsApp, onDeleteSuccess, onRefresh,
  isLoading, onLoadMore, hasMore, isLoadingMore, searchTokens, highlightedRequestId, triggerHighlight,
  paymentFilter: externalPaymentFilter,
  setPaymentFilter: externalSetPaymentFilter,
  availablePaymentTypes: externalAvailablePaymentTypes,
}) => {
  const { 
    settings, setPage, setSelectedRequestId, showConfirmModal, 
    deleteRequest, deletePendingRequest, updatePendingRequest, addNotification, can, updateRequest, createActivityLog,
    brokers, ensureEntitiesLoaded, updateClient, addClient, sendWhatsAppMessage, fetchCarModelsByMake,
    searchClients, ensureLocalClient, systemDefaultClient, incomingRequest
  } = useAppContext();

  const [historyCacheVersion, setHistoryCacheVersion] = useState(() => globalHistoryCacheVersion);
  const lastInvalidatedIncomingIdRef = useRef<string | null>(null);

  useEffect(() => {
    const syncVersion = () => setHistoryCacheVersion(globalHistoryCacheVersion);
    historyVersionListeners.add(syncVersion);
    return () => {
      historyVersionListeners.delete(syncVersion);
    };
  }, []);

  useEffect(() => {
    if (!incomingRequest || lastInvalidatedIncomingIdRef.current === incomingRequest.id) return;
    lastInvalidatedIncomingIdRef.current = incomingRequest.id;
    knownTableRequestIds.add(incomingRequest.id);

    if (invalidateHistoryCachesForRequest(incomingRequest, cars)) {
      bumpHistoryCacheVersion();
    }
  }, [incomingRequest, cars]);

  useEffect(() => {
    if (!requests || requests.length === 0) return;

    if (knownTableRequestIds.size === 0) {
      requests.forEach(r => knownTableRequestIds.add(r.id));
      return;
    }

    const newlyAdded = requests.filter(r => !knownTableRequestIds.has(r.id));
    if (newlyAdded.length === 0) return;

    newlyAdded.forEach(r => knownTableRequestIds.add(r.id));

    // Only invalidate on small live additions (e.g. locally created/converted requests or Realtime inserts),
    // not bulk page loads or date-range switches.
    if (newlyAdded.length <= 5) {
      let didInvalidate = false;
      newlyAdded.forEach(req => {
        if (invalidateHistoryCachesForRequest(req, cars)) {
          didInvalidate = true;
        }
      });
      if (didInvalidate) {
        bumpHistoryCacheVersion();
      }
    }
  }, [requests, cars]);

  // Quick Edit Modals for Waiting Payment Requests
  const [clientModalRequest, setClientModalRequest] = useState<InspectionRequest | null>(null);
  const [editClientName, setEditClientName] = useState('');
  const [editClientPhone, setEditClientPhone] = useState('');
  const [dismissedModalSuggestion, setDismissedModalSuggestion] = useState(false);
  const [isSavingClient, setIsSavingClient] = useState(false);

  const [carModalRequest, setCarModalRequest] = useState<InspectionRequest | null>(null);
  const [editMakeId, setEditMakeId] = useState('');
  const [editMakeNameAr, setEditMakeNameAr] = useState('');
  const [editMakeNameEn, setEditMakeNameEn] = useState('');
  const [editModelId, setEditModelId] = useState('');
  const [editModelNameAr, setEditModelNameAr] = useState('');
  const [editModelNameEn, setEditModelNameEn] = useState('');
  const [editYear, setEditYear] = useState<number>(new Date().getFullYear());
  const [editPlate, setEditPlate] = useState('');
  const [editVin, setEditVin] = useState('');
  const [editInspectionTypeId, setEditInspectionTypeId] = useState('');
  const [editPrice, setEditPrice] = useState<number>(0);
  const [isSavingCar, setIsSavingCar] = useState(false);

  // Search states for Car Modal
  const [makeSearchTerm, setMakeSearchTerm] = useState('');
  const [isMakeDropdownOpen, setIsMakeDropdownOpen] = useState(false);
  const [modelSearchTerm, setModelSearchTerm] = useState('');
  const [isModelDropdownOpen, setIsModelDropdownOpen] = useState(false);
  const [inspectionSearchTerm, setInspectionSearchTerm] = useState('');
  const [isInspectionDropdownOpen, setIsInspectionDropdownOpen] = useState(false);

  const filteredMakesForEdit = useMemo(() => {
    if (!makeSearchTerm.trim()) return carMakes.slice(0, 30);
    const term = makeSearchTerm.toLowerCase();
    return carMakes.filter(m => 
      (m.name_ar && m.name_ar.toLowerCase().includes(term)) || 
      (m.name_en && m.name_en.toLowerCase().includes(term))
    ).slice(0, 30);
  }, [carMakes, makeSearchTerm]);

  const filteredModelsForEdit = useMemo(() => {
    const list = editMakeId ? carModels.filter(m => m.make_id === editMakeId) : carModels;
    if (!modelSearchTerm.trim()) return list.slice(0, 30);
    const term = modelSearchTerm.toLowerCase();
    return list.filter(m => 
      (m.name_ar && m.name_ar.toLowerCase().includes(term)) || 
      (m.name_en && m.name_en.toLowerCase().includes(term))
    ).slice(0, 30);
  }, [carModels, editMakeId, modelSearchTerm]);

  const filteredInspectionsForEdit = useMemo(() => {
    if (!inspectionSearchTerm.trim()) return inspectionTypes;
    const term = inspectionSearchTerm.toLowerCase();
    return inspectionTypes.filter(t => 
      (t.name && t.name.toLowerCase().includes(term)) || 
      String(t.price).includes(term)
    );
  }, [inspectionTypes, inspectionSearchTerm]);

  const filteredCarModels = useMemo(() => {
    if (!editMakeId) return [];
    return carModels.filter(m => m.make_id === editMakeId);
  }, [carModels, editMakeId]);

  const openQuickEditClient = (req: InspectionRequest) => {
    setClientModalRequest(req);
    setDismissedModalSuggestion(false);
    const info = getClientInfo(req.client_id, req);
    const client = clients.find(c => c.id === req.client_id);
    const clientName = (info.name && info.name !== 'غير معروف') ? info.name : (client?.name || '');
    const clientPhone = info.phone || client?.phone || '';
    setEditClientName(clientName);
    setEditClientPhone(clientPhone);
  };

  const handleSaveClient = async (andSendWhatsApp: boolean) => {
    if (!clientModalRequest) return;
    if (!editClientName.trim() && !editClientPhone.trim()) {
      addNotification({ title: 'تنبيه', message: 'يرجى إدخال اسم أو رقم هاتف العميل.', type: 'warning' });
      return;
    }

    setIsSavingClient(true);
    try {
      const isPending = (clientModalRequest as any)._isPending;
      if (isPending) {
        await updatePendingRequest(clientModalRequest.id, {
          client_name: editClientName.trim(),
          client_phone: editClientPhone.trim()
        });
      } else {
        let client = clients.find(c => c.id === clientModalRequest.client_id);
        if (!client && clientModalRequest.client_id) {
          try {
            const { data: dbClient } = await supabase
              .from('clients')
              .select('*')
              .eq('id', clientModalRequest.client_id)
              .maybeSingle();
            if (dbClient) {
              client = dbClient as Client;
              if (ensureLocalClient) ensureLocalClient(client);
            }
          } catch (fetchErr) {
            console.warn('Failed to fetch client from DB before saving:', fetchErr);
          }
        }

        const cleanEditPhone = cleanSaudiPhoneNumber(editClientPhone) || editClientPhone.replace(/\D/g, '');
        const cleanExistingPhone = client ? (cleanSaudiPhoneNumber(client.phone) || client.phone?.replace(/\D/g, '')) : '';
        const trimmedName = editClientName.trim();
        const trimmedPhone = editClientPhone.trim();
        const currentSnapshotName = clientModalRequest.client_snapshot?.name || clientModalRequest.inspection_data?.client_snapshot?.name;

        const isGeneralClient = Boolean(
          client?.is_system_default ||
          client?.phone === '0000000000' ||
          (systemDefaultClient && clientModalRequest.client_id === systemDefaultClient.id)
        );

        const isSamePhone = Boolean(
          client &&
          !isGeneralClient &&
          (
            (cleanExistingPhone && cleanEditPhone && (
              cleanExistingPhone === cleanEditPhone ||
              (cleanExistingPhone.length >= 8 && cleanEditPhone.length >= 8 && cleanExistingPhone.slice(-8) === cleanEditPhone.slice(-8))
            )) ||
            (!cleanExistingPhone && !cleanEditPhone && (client.phone || '').trim() === trimmedPhone)
          )
        );

        const buildUpdatedInspectionData = (snapshot?: { name: string; phone: string }) => {
          const nextData: Record<string, any> = {
            ...(clientModalRequest.inspection_data || {}),
            ...(snapshot ? { client_snapshot: snapshot } : {})
          };
          const existingSug = nextData.pending_name_suggestion as PendingClientNameSuggestion | undefined;
          if (existingSug) {
            if (trimmedName && trimmedName === (existingSug.suggested_name || '').trim()) {
              delete nextData.pending_name_suggestion;
            } else if (dismissedModalSuggestion) {
              nextData.pending_name_suggestion = { ...existingSug, dismissed: true };
            }
          }
          return nextData;
        };

        const existingModalSuggestion = clientModalRequest.inspection_data?.pending_name_suggestion as PendingClientNameSuggestion | undefined;
        const shouldPersistSuggestionState = Boolean(
          existingModalSuggestion &&
          ((trimmedName && trimmedName === (existingModalSuggestion.suggested_name || '').trim()) || dismissedModalSuggestion)
        );

        if (isGeneralClient || trimmedPhone === '0000000000') {
          if (trimmedPhone !== '0000000000' && cleanEditPhone.length >= 8) {
            const searchPart = cleanEditPhone.slice(-8);
            let target = clients.find(c => !c.is_system_default && c.phone && (cleanSaudiPhoneNumber(c.phone) === cleanEditPhone || c.phone.replace(/\D/g, '').endsWith(searchPart)));
            if (!target) {
              const dbMatches = await searchClients(editClientPhone);
              target = dbMatches.find(c => !c.is_system_default && c.phone && (cleanSaudiPhoneNumber(c.phone) === cleanEditPhone || c.phone.replace(/\D/g, '').endsWith(searchPart)));
              if (target && ensureLocalClient) ensureLocalClient(target);
            }
            if (!target) {
              target = await addClient({
                id: `cli_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
                name: trimmedName || 'عميل',
                phone: trimmedPhone,
                created_at: new Date().toISOString()
              } as Client);
            }
            const updatedSnapshot = { name: trimmedName || target.name, phone: trimmedPhone || target.phone };
            await updateRequest({
              id: clientModalRequest.id,
              client_id: target.id,
              client_snapshot: updatedSnapshot,
              inspection_data: buildUpdatedInspectionData(updatedSnapshot)
            });
          } else if ((trimmedName && currentSnapshotName !== trimmedName) || shouldPersistSuggestionState) {
            const updatedSnapshot = { name: trimmedName || currentSnapshotName || client?.name || 'عميل عام', phone: trimmedPhone || client?.phone || '0000000000' };
            await updateRequest({
              id: clientModalRequest.id,
              client_snapshot: updatedSnapshot,
              inspection_data: buildUpdatedInspectionData(updatedSnapshot)
            });
          }
        } else if (isSamePhone && client) {
          // Same client (same real phone)! Update client name in DB and request snapshot
          if (trimmedName && (client.name || '').trim() !== trimmedName) {
            await updateClient({
              ...client,
              name: trimmedName
            });
          }
          // Update the current request's own snapshot so the corrected name reflects immediately on this request
          if ((trimmedName && currentSnapshotName !== trimmedName) || shouldPersistSuggestionState) {
            const updatedSnapshot = { name: trimmedName || currentSnapshotName || client.name, phone: trimmedPhone || client.phone };
            await updateRequest({
              id: clientModalRequest.id,
              client_snapshot: updatedSnapshot,
              inspection_data: buildUpdatedInspectionData(updatedSnapshot)
            });
          }
        } else {
          // Phone changed! Unlink previous client without modifying their record, search or create new client
          const searchPart = cleanEditPhone.slice(-8);
          let target = clients.find(c => !c.is_system_default && c.phone && (cleanSaudiPhoneNumber(c.phone) === cleanEditPhone || c.phone.replace(/\D/g, '').endsWith(searchPart)));
          if (!target && cleanEditPhone.length >= 8) {
            const dbMatches = await searchClients(editClientPhone);
            target = dbMatches.find(c => !c.is_system_default && c.phone && (cleanSaudiPhoneNumber(c.phone) === cleanEditPhone || c.phone.replace(/\D/g, '').endsWith(searchPart)));
            if (target && ensureLocalClient) ensureLocalClient(target);
          }
          if (!target) {
            target = await addClient({
              id: `cli_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
              name: trimmedName || 'عميل',
              phone: trimmedPhone,
              created_at: new Date().toISOString()
            } as Client);
          }
          const updatedSnapshot = { name: trimmedName || target.name, phone: trimmedPhone || target.phone };
          await updateRequest({
            id: clientModalRequest.id,
            client_id: target.id,
            client_snapshot: updatedSnapshot,
            inspection_data: buildUpdatedInspectionData(updatedSnapshot)
          });
        }
      }

      if (andSendWhatsApp) {
        const normalizedPhone = arabicToEnglishNumerals(String(editClientPhone || ''));
        let phone = normalizedPhone.replace(/\D/g, '');
        if (phone.startsWith('00966')) phone = phone.substring(2);
        else if (phone.startsWith('05')) phone = '966' + phone.substring(1);
        else if (phone.length === 9 && phone.startsWith('5')) phone = '966' + phone;

        if (!phone || phone.length < 9) {
          addNotification({ title: 'تنبيه', message: 'تم حفظ البيانات، ولكن رقم الهاتف غير صحيح لإرسال واتساب.', type: 'warning' });
        } else {
          const formatShortRequestNumber = (num: string | number) => {
            const str = String(num);
            if (str.length >= 4) return str.replace(/(\d)(\d{3})$/, '$1-$2');
            return str;
          };
          const shortReqNum = formatShortRequestNumber(clientModalRequest.request_number);
          let carDetails = 'غير محدد';
          if (clientModalRequest.car_snapshot) {
            const snap = clientModalRequest.car_snapshot;
            carDetails = [snap.make_ar || snap.make_en, snap.model_ar || snap.model_en, snap.year].filter(Boolean).join(' ') || 'غير محدد';
          }
          const message = `*تذكير بالدفع — مركز الراشد*\n\nالمكرم *${editClientName.trim() || 'العميل'}* ،\nنُذكّركم بأن الطلب *\u200E#${shortReqNum}\u200E* بانتظار الدفع:\n\n▪️ السيارة: ${carDetails}\n💵 المبلغ: *《 ${clientModalRequest.price} ريال 》*\n\nيرجى السداد لدى *المحاسب لبدء الفحص* .\n\n*إدارة مركز الراشد*`;
          await sendWhatsAppMessage(phone, message, editClientName.trim());
        }
      }

      addNotification({
        title: andSendWhatsApp ? 'تم الحفظ والإرسال' : 'تم الحفظ',
        message: andSendWhatsApp ? 'تم تحديث بيانات العميل وإرسال رسالة الدفع عبر واتساب.' : 'تم تحديث بيانات العميل بنجاح.',
        type: 'success'
      });
      if (onRefresh) onRefresh();
      setClientModalRequest(null);
    } catch (err: any) {
      console.error('Error saving client:', err);
      addNotification({ title: 'خطأ', message: 'فشل حفظ بيانات العميل.', type: 'error' });
    } finally {
      setIsSavingClient(false);
    }
  };

  const openQuickEditCar = (req: InspectionRequest) => {
    setCarModalRequest(req);
    const snap: any = req.car_snapshot || {};
    const make = carMakes.find(m => m.name_ar === snap.make_ar || m.name_en === snap.make_en);
    setEditMakeId(make?.id || '');
    const mNameAr = snap.make_ar || make?.name_ar || '';
    const mNameEn = snap.make_en || make?.name_en || '';
    setEditMakeNameAr(mNameAr);
    setEditMakeNameEn(mNameEn);
    setMakeSearchTerm(mNameAr ? `${mNameAr} (${mNameEn || ''})`.trim() : mNameEn || '');

    const mdlNameAr = snap.model_ar || '';
    const mdlNameEn = snap.model_en || '';
    setEditModelId('');
    setEditModelNameAr(mdlNameAr);
    setEditModelNameEn(mdlNameEn);
    setModelSearchTerm(mdlNameAr ? `${mdlNameAr} (${mdlNameEn || ''})`.trim() : mdlNameEn || '');

    setEditYear(snap.year || new Date().getFullYear());
    setEditPlate((snap as any).plate_number || (snap as any).plate || (req as any).plate_number || '');
    setEditVin(snap.vin || (req as any).vin || '');
    
    setEditInspectionTypeId(req.inspection_type_id || '');
    const it = inspectionTypes.find(t => t.id === req.inspection_type_id);
    setInspectionSearchTerm(it ? `${it.name} (${it.price} ريال)` : '');

    setEditPrice(req.price || 0);

    setIsMakeDropdownOpen(false);
    setIsModelDropdownOpen(false);
    setIsInspectionDropdownOpen(false);

    if (make?.id) {
      fetchCarModelsByMake(make.id);
    }
  };

  const handleMakeSelect = (makeId: string) => {
    setEditMakeId(makeId);
    const m = carMakes.find(item => item.id === makeId);
    setEditMakeNameAr(m?.name_ar || '');
    setEditMakeNameEn(m?.name_en || '');
    setEditModelId('');
    setEditModelNameAr('');
    setEditModelNameEn('');
    if (makeId) {
      fetchCarModelsByMake(makeId);
    }
  };

  const handleModelSelect = (modelId: string) => {
    setEditModelId(modelId);
    const mdl = carModels.find(item => item.id === modelId);
    setEditModelNameAr(mdl?.name_ar || '');
    setEditModelNameEn(mdl?.name_en || '');
  };

  const handleSaveCar = async () => {
    if (!carModalRequest) return;
    setIsSavingCar(true);
    try {
      const updatedSnapshot = {
        make_ar: editMakeNameAr,
        make_en: editMakeNameEn,
        model_ar: editModelNameAr,
        model_en: editModelNameEn,
        year: Number(editYear),
        plate_number: editPlate.trim(),
        vin: editVin.trim()
      };

      const isPending = (carModalRequest as any)._isPending;
      if (isPending) {
        await updatePendingRequest(carModalRequest.id, {
          car_snapshot: updatedSnapshot,
          car_year: Number(editYear),
          plate_number: editPlate.trim(),
          vin: editVin.trim(),
          inspection_type_id: editInspectionTypeId,
          price: Number(editPrice)
        });
      } else {
        await updateRequest({
          id: carModalRequest.id,
          car_snapshot: updatedSnapshot,
          inspection_type_id: editInspectionTypeId,
          price: Number(editPrice)
        });
      }

      addNotification({
        title: 'تم الحفظ',
        message: 'تم تحديث بيانات السيارة ونوع الفحص والسعر بنجاح.',
        type: 'success'
      });
      if (onRefresh) onRefresh();
      setCarModalRequest(null);
    } catch (err) {
      console.error('Error saving car details:', err);
      addNotification({ title: 'خطأ', message: 'فشل حفظ بيانات السيارة.', type: 'error' });
    } finally {
      setIsSavingCar(false);
    }
  };

  const [activeBrokerMenuId, setActiveBrokerMenuId] = useState<string | null>(null);
  const brokerMenuRef = useRef<HTMLDivElement>(null);
  const [brokerSearchTerm, setBrokerSearchTerm] = useState('');
  const [manualCommission, setManualCommission] = useState<number | ''>('');
  const [tempSelectedBrokerId, setTempSelectedBrokerId] = useState<string | null>(null);

  // Close broker menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (brokerMenuRef.current && !brokerMenuRef.current.contains(event.target as Node)) {
        setActiveBrokerMenuId(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (activeBrokerMenuId) {
      setBrokerSearchTerm('');
      setManualCommission('');
      setTempSelectedBrokerId(null);
    }
  }, [activeBrokerMenuId]);

  const filteredBrokersForMenu = useMemo(() => {
    if (!brokerSearchTerm.trim()) return brokers.filter(b => b.is_active);
    const term = brokerSearchTerm.toLowerCase();
    return brokers.filter(b => 
      b.is_active && (b.name.toLowerCase().includes(term) || (b.phone && b.phone.includes(term)))
    );
  }, [brokers, brokerSearchTerm]);

  const handleQuickAssignBroker = async (request: InspectionRequest, brokerId: string | null, commission?: number) => {
    try {
        const selectedBroker = brokers.find(b => b.id === brokerId);
        const updatedRequest = {
            ...request,
            broker: brokerId ? {
                id: brokerId,
                commission: commission ?? (selectedBroker?.default_commission || 0)
            } : null
        };
        
        await updateRequest(updatedRequest);
        addNotification({ 
            title: 'نجاح', 
            message: brokerId ? `تم ربط السمسار ${selectedBroker?.name} بنجاح` : 'تم إزالة السمسار بنجاح', 
            type: 'success' 
        });
        setActiveBrokerMenuId(null);
    } catch (error) {
        addNotification({ title: 'خطأ', message: 'فشل تحديث بيانات السمسار', type: 'error' });
    }
  };

  const [internalPaymentFilter, setInternalPaymentFilter] = useState<PaymentType | 'الكل'>('الكل');
  const [selectedClientForHistory, setSelectedClientForHistory] = useState<Client | null>(null);

  const paymentFilter = externalPaymentFilter !== undefined ? externalPaymentFilter : internalPaymentFilter;
  const setPaymentFilter = externalSetPaymentFilter !== undefined ? externalSetPaymentFilter : setInternalPaymentFilter;
  const design = settings.design || 'aero';
  const isWaitingTable = title === 'طلبات بانتظار الدفع';
  const tableContainerRef = useRef<HTMLDivElement>(null);

  // Expand search tokens to include translations (Arabic <-> English)
  const expandedSearchTokens = useMemo(() => {
    if (!searchTokens || searchTokens.length === 0) return [];
    
    const expanded = new Set<string>();
    
    // Create maps for plate characters
    const arToEnPlate = new Map<string, string>();
    const enToArPlate = new Map<string, string>();
    if (settings?.plateCharacters) {
        settings.plateCharacters.forEach(pc => {
            const arClean = pc.ar.replace('ـ', '');
            arToEnPlate.set(arClean, pc.en.toLowerCase());
            enToArPlate.set(pc.en.toLowerCase(), arClean);
        });
    }

    searchTokens.forEach(token => {
        const lowerToken = token.toLowerCase();
        expanded.add(lowerToken);

        // 1. Check Car Makes
        const matchingMake = carMakes.find(m => m.name_ar.toLowerCase().includes(lowerToken) || m.name_en.toLowerCase().includes(lowerToken));
        if (matchingMake) {
            expanded.add(matchingMake.name_ar.toLowerCase());
            expanded.add(matchingMake.name_en.toLowerCase());
        }

        // 2. Check Car Models
        const matchingModel = carModels.find(m => m.name_ar.toLowerCase().includes(lowerToken) || m.name_en.toLowerCase().includes(lowerToken));
        if (matchingModel) {
            expanded.add(matchingModel.name_ar.toLowerCase());
            expanded.add(matchingModel.name_en.toLowerCase());
        }

        // 3. Plate Letters & Numbers extraction
        const lettersEn = lowerToken.replace(/[^a-z]/g, '');
        const lettersAr = lowerToken.replace(/[^\u0600-\u06FF]/g, '');
        const numbers = lowerToken.replace(/[^0-9]/g, '');

        if (numbers) {
            expanded.add(numbers);
        }

        if (lettersEn && lettersEn.length <= 4) {
            let isAllPlateChars = true;
            let arEquivalent = '';
            for (const char of lettersEn) {
                if (!enToArPlate.has(char)) isAllPlateChars = false;
                arEquivalent += enToArPlate.get(char) || char;
            }
            if (isAllPlateChars) {
                expanded.add(arEquivalent);
                expanded.add(arEquivalent.split('').join(' '));
                expanded.add(arEquivalent.split('').join('  '));
                expanded.add(lettersEn.split('').join(' '));
                expanded.add(lettersEn.split('').join('  '));
            }
        }

        if (lettersAr && lettersAr.length <= 4) {
            let isAllPlateChars = true;
            let enEquivalent = '';
            for (const char of lettersAr) {
                if (!arToEnPlate.has(char)) isAllPlateChars = false;
                enEquivalent += arToEnPlate.get(char) || char;
            }
            if (isAllPlateChars) {
                expanded.add(enEquivalent);
                expanded.add(enEquivalent.split('').join(' '));
                expanded.add(enEquivalent.split('').join('  '));
                expanded.add(lettersAr.split('').join(' '));
                expanded.add(lettersAr.split('').join('  '));
            }
        }
    });

    // Filter out empty strings and sort by length descending to match longer phrases first
    return Array.from(expanded).filter(t => t.trim().length > 0).sort((a, b) => b.length - a.length);
  }, [searchTokens, carMakes, carModels, settings?.plateCharacters]);

  const availablePaymentTypes = useMemo(() => {
      if (externalAvailablePaymentTypes) return externalAvailablePaymentTypes;
      const types = new Set<PaymentType>();
      requests.forEach(req => {
          if (req.payment_type) types.add(req.payment_type);
      });
      return Array.from(types);
  }, [requests, externalAvailablePaymentTypes]);

  const displayedRequests = useMemo(() => {
      return requests.filter(req => {
          if (paymentFilter === 'الكل') return true;
          return req.payment_type === paymentFilter;
      });
  }, [requests, paymentFilter]);

  useEffect(() => {
    const tableContainer = tableContainerRef.current;
    if (!tableContainer) return;

    const handleWheel = (e: WheelEvent) => {
      const { deltaY } = e;
      const isScrollingDown = deltaY > 0;
      const isScrollingUp = deltaY < 0;

      // Find the main scrollable container
      const mainContent = document.querySelector('main');
      if (!mainContent) return;

      // Check if main content is at bottom
      const isMainAtBottom = Math.abs(mainContent.scrollHeight - mainContent.scrollTop - mainContent.clientHeight) < 2;
      const isMainAtTop = mainContent.scrollTop === 0;
      
      // Check if table container is at top/bottom
      const isTableAtTop = tableContainer.scrollTop === 0;

      if (isScrollingDown) {
        if (!isMainAtBottom) {
          // Scroll main content instead of table
          mainContent.scrollTop += deltaY;
          e.preventDefault();
        }
      } else if (isScrollingUp) {
        if (isTableAtTop && !isMainAtTop) {
          // Scroll main content instead of table
          mainContent.scrollTop += deltaY;
          e.preventDefault();
        }
      }
    };

    tableContainer.addEventListener('wheel', handleWheel, { passive: false });
    return () => tableContainer.removeEventListener('wheel', handleWheel);
  }, []);

  // Scroll to highlighted row when it changes
  useEffect(() => {
    if (highlightedRequestId && tableContainerRef.current) {
      const rowElement = document.getElementById(`request-row-${highlightedRequestId}`);
      if (rowElement) {
        // Scroll the row into view smoothly
        rowElement.scrollIntoView({ behavior: 'smooth', block: 'center' });
        
        // Remove the highlight after a delay
        setTimeout(() => {
            if (triggerHighlight) {
                triggerHighlight(''); // Clear highlight
            }
        }, 3000);
      }
    }
  }, [highlightedRequestId, triggerHighlight]);

  // State for Car Search Modal - Removed



  const missingClientIdsRef = useRef<Set<string>>(new Set());
  const missingCarIdsRef = useRef<Set<string>>(new Set());

  const getClientInfo = (clientId: string, req?: InspectionRequest) => {
    const rawPending = (req as any)?._rawPending;
    if (rawPending) {
      return {
        name: rawPending.client_name || 'غير معروف',
        phone: rawPending.client_phone || '',
      };
    }
    const client = clients.find(c => c.id === clientId);
    if (client) {
      const resolvedName = resolveRequestClientName(req, client);
      return {
        name: resolvedName || client.name || 'غير معروف',
        phone: client.phone || '',
      };
    }
    if (clientId && req && !missingClientIdsRef.current.has(clientId)) {
      missingClientIdsRef.current.add(clientId);
      ensureEntitiesLoaded([req]);
    }
    return {
      name: 'غير معروف',
      phone: '',
    };
  };
  
  const getCarInfo = (carId: string, req?: InspectionRequest) => {
    const car = cars.find(c => c.id === carId);
    if (carId && !car && req && !missingCarIdsRef.current.has(carId)) {
      missingCarIdsRef.current.add(carId);
      ensureEntitiesLoaded([req]);
    }
    const snap = req?.car_snapshot;

    const makeObj = car ? carMakes.find(m => m.id === car.make_id) : undefined;
    const modelObj = car ? carModels.find(m => m.id === car.model_id) : undefined;

    const finalMake = makeObj?.name_en || makeObj?.name_ar || snap?.make_en || snap?.make_ar || '';
    const finalModel = modelObj?.name_en || modelObj?.name_ar || snap?.model_en || snap?.model_ar || '';
    const finalYear = car?.year || snap?.year || '';

    const displayName = `${finalMake} ${finalModel} ${finalYear ? `(${finalYear})` : ''}`.trim() || 'غير معروف';

    const raw = {
        make: finalMake,
        model: finalModel,
        year: finalYear || 0
    };

    const targetVin = (car?.vin || snap?.vin || '').trim();
    const targetPlate = (car?.plate_number || snap?.plate_number || '').trim();
    const targetPlateEn = (car?.plate_number_en || snap?.plate_number_en || '').trim();

    // VIN Display Logic
    if (targetVin) {
        return {
          name: displayName,
          plate: `شاصي: ${targetVin}`,
          raw
        };
    }

    if (!targetPlate) {
         return {
          name: displayName,
          plate: 'بدون لوحة',
          raw
        };
    }

    // Support legacy "شاصي" in plate_number just in case
    if (targetPlate.startsWith('شاصي')) {
        return {
          name: displayName,
          plate: targetPlate,
          raw
        };
    }

    // Normal Plate Display
    const plateParts = targetPlate.split(' ');
    const plateLettersString = plateParts.filter(part => !/^\d+$/.test(part)).join('');
    const plateNumbers = plateParts.find(part => /^\d+$/.test(part)) || '';
    
    let finalPlateLetters = '';
    
    if (plateDisplayLanguage === 'en' && targetPlateEn) {
        // Use the stored reversed English plate if available
        const enParts = targetPlateEn.split(' ');
        const enLetters = enParts.filter(part => !/^\d+$/.test(part)).join(' ');
        finalPlateLetters = enLetters; // Already stored in correct visual order (e.g. R N B)
    } else {
        finalPlateLetters = plateLettersString.split('').join(' ');
    }

    const plateDisplay = [finalPlateLetters, plateNumbers].filter(Boolean).join('  ');

    return {
      name: displayName,
      plate: plateDisplay,
      raw
    };
  };
  
  const handlePrint = (e: React.MouseEvent, requestId: string) => {
    e.stopPropagation();
    const url = `${window.location.origin}${window.location.pathname}?page=print-report&requestId=${requestId}&from=print`;
    window.open(url, '_blank');
  };
  
  const handleViewDraft = (e: React.MouseEvent, requestId: string) => {
    e.stopPropagation();
    setSelectedRequestId(requestId);
    setPage('request-draft');
  };

  const handleDelete = (e: React.MouseEvent, request: InspectionRequest) => {
    e.stopPropagation();
    showConfirmModal({
        title: `حذف الطلب رقم ${request.request_number}`,
        message: 'هل أنت متأكد من حذف هذا الطلب؟ لا يمكن التراجع عن هذا الإجراء.',
        onConfirm: async () => {
            try {
                if ((request as any)._isPending) {
                    const pendingId = (request as any)._rawPending?.id || request.id;
                    await deletePendingRequest(pendingId);
                } else {
                    await deleteRequest(request.id);
                }
                addNotification({ title: 'نجاح', message: 'تم حذف الطلب بنجاح.', type: 'success' });
                // Notify parent component to update local list
                if (onDeleteSuccess) {
                    onDeleteSuccess(request.id);
                }
            } catch (error) {
                addNotification({ title: 'خطأ', message: 'فشل حذف الطلب.', type: 'error' });
            }
        }
    });
  };

  const handleRevertStatus = (e: React.MouseEvent, request: InspectionRequest) => {
    e.stopPropagation();
    showConfirmModal({
        title: `إعادة فتح الطلب`,
        message: `هل أنت متأكد من تغيير حالة الطلب رقم ${request.request_number} إلى "قيد التنفيذ"؟`,
        onConfirm: async () => {
            try {
                const newLog = createActivityLog('غيّر حالة الطلب', `من "مكتمل" إلى "قيد التنفيذ" للطلب #${request.request_number}`);
                const updatedLog = newLog ? [newLog, ...(request.activity_log || [])] : request.activity_log;
                await updateRequest({ ...request, status: RequestStatus.IN_PROGRESS, activity_log: updatedLog });
                addNotification({ title: 'نجاح', message: 'تم إعادة فتح الطلب.', type: 'success' });
            } catch (error) {
                addNotification({ title: 'خطأ', message: 'فشل تغيير حالة الطلب.', type: 'error' });
            }
        }
    });
};

  const handleCarClick = (e: React.MouseEvent, carInfo: any) => {
      e.stopPropagation();
      if (carInfo.raw) {
          const query = `${carInfo.raw.make} ${carInfo.raw.model} ${carInfo.raw.year}`;
          const url = `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(query)}`;
          
          // Open in a centered popup window
          const width = 1024;
          const height = 800;
          const left = (window.screen.width - width) / 2;
          const top = (window.screen.height - height) / 2;
          
          window.open(
              url, 
              'GoogleImageSearch', 
              `width=${width},height=${height},top=${top},left=${left},resizable=yes,scrollbars=yes,status=yes`
          );
      }
  };


  const primaryColor = design === 'classic' ? 'teal' : design === 'glass' ? 'indigo' : 'blue';
  const toggleCheckedClasses = design === 'classic' ? 'peer-checked:bg-teal-600' : design === 'glass' ? 'peer-checked:bg-indigo-600' : 'peer-checked:bg-blue-600';

  const getStatusIndicator = () => {
        if (isRefreshing) {
             return (
                <div className="flex items-center gap-1.5 text-xs text-slate-400 dark:text-slate-500 animate-pulse bg-slate-100 dark:bg-slate-700/50 px-2 py-1 rounded-full" title="يتم التحديث">
                    <RefreshCwIcon className="w-3 h-3 animate-spin" />
                    <span>تحديث...</span>
                </div>
            );
        }
        if (isLive) {
            return (
                <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1.5 text-xs text-green-600 dark:text-green-400 font-semibold bg-green-50 dark:bg-green-900/20 px-2 py-1 rounded-full border border-green-100 dark:border-green-900/30" title="تحديثات مباشرة">
                        <span className="relative flex h-2 w-2">
                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                            <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
                        </span>
                        <span>مباشر</span>
                    </div>
                    {onRefresh && (
                        <button
                            onClick={onRefresh}
                            className="p-1.5 rounded-full text-slate-400 hover:text-blue-600 hover:bg-slate-100 dark:hover:bg-slate-700 transition-all border border-transparent hover:border-slate-200 dark:hover:border-slate-600"
                            title="تحديث البيانات يدوياً"
                        >
                            <RefreshCwIcon className="w-3.5 h-3.5" />
                        </button>
                    )}
                </div>
            );
        }
        return null;
    };
    
    // Helper to determine row background class based on payment status
    const getRowClasses = (req: InspectionRequest) => {
        const baseClasses = "group border-b align-middle transition-colors duration-150 last:border-0";
        const highlightClass = req.id === highlightedRequestId ? 'animate-highlight' : '';
        
        // Waiting Payment Requests
        if (req.status === RequestStatus.WAITING_PAYMENT || req.payment_type === PaymentType.WaitingPayment) {
             return `${baseClasses} bg-purple-50/40 border-purple-100 dark:bg-purple-900/10 dark:border-purple-900/30 hover:bg-purple-100/50 dark:hover:bg-purple-900/20 ${highlightClass}`;
        }

        // Highlight Unpaid (Debt) Requests
        if (req.payment_type === PaymentType.Unpaid) {
             return `${baseClasses} bg-rose-50 border-rose-100 dark:bg-rose-900/10 dark:border-rose-900/30 hover:bg-rose-100 dark:hover:bg-rose-900/20 ${highlightClass}`;
        }
        
        // Highlight Transfer Requests (Often need verification)
        if (req.payment_type === PaymentType.Transfer) {
             return `${baseClasses} bg-amber-50 border-amber-100 dark:bg-amber-900/10 dark:border-amber-900/30 hover:bg-amber-100 dark:hover:bg-amber-900/20 ${highlightClass}`;
        }

        // Default styling
        return `${baseClasses} bg-white border-slate-100 dark:bg-slate-800 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/30 ${highlightClass}`;
    };


  return (
    <div className={`bg-white dark:bg-slate-800 rounded-2xl shadow-lg border border-slate-100 dark:border-slate-700 overflow-hidden relative ${isWaitingTable ? 'border-purple-200 dark:border-purple-800 shadow-purple-100 dark:shadow-none' : ''}`}>
      <div className={`flex flex-wrap justify-between items-center p-4 sm:p-5 gap-3 border-b border-slate-100 dark:border-slate-700/50 ${isWaitingTable ? 'bg-purple-50/50 dark:bg-purple-900/20' : 'bg-slate-50/50 dark:bg-slate-800/50'}`}>
        <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-start">
            <h3 className={`text-lg font-bold ${isWaitingTable ? 'text-purple-800 dark:text-purple-200' : 'text-slate-800 dark:text-slate-100'}`}>{title}</h3>
            {getStatusIndicator()}
        </div>
        
        {!isWaitingTable && can('view_requests_payment_filters') && availablePaymentTypes.length > 0 && (
            <div className="flex-1 flex items-center justify-start sm:justify-center gap-2 overflow-x-auto hide-scrollbar w-full sm:w-auto order-3 sm:order-none pb-1 sm:pb-0">
                <button
                    onClick={() => setPaymentFilter('الكل')}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap ${
                        paymentFilter === 'الكل' 
                        ? 'bg-blue-600 text-white shadow-md' 
                        : 'bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-600'
                    }`}
                >
                    الكل
                </button>
                {availablePaymentTypes.map(type => (
                    <button
                        key={type}
                        onClick={() => setPaymentFilter(type)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-full transition-colors whitespace-nowrap ${
                            paymentFilter === type 
                            ? 'bg-blue-600 text-white shadow-md' 
                            : 'bg-white dark:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-600'
                        }`}
                    >
                        {type === PaymentType.Split ? 'مجزأ' : 
                         type === PaymentType.Unpaid ? 'آجل' : type}
                    </button>
                ))}
            </div>
        )}

        {setPlateDisplayLanguage && (
          <label htmlFor="plate-lang-toggle" className="flex items-center cursor-pointer group shrink-0">
            <span className="mr-3 text-sm font-medium text-slate-600 dark:text-slate-400 group-hover:text-slate-800 dark:group-hover:text-slate-200 transition-colors">
              <span className="hidden sm:inline">عرض الأحرف الإنجليزية</span>
              <span className="sm:hidden">لوحة ABC</span>
            </span>
            <div className="relative">
              <input 
                type="checkbox" 
                id="plate-lang-toggle" 
                className="sr-only peer"
                checked={plateDisplayLanguage === 'en'}
                onChange={(e) => setPlateDisplayLanguage(e.target.checked ? 'en' : 'ar')}
              />
              <div className={`w-11 h-6 bg-slate-200 rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-slate-600 ${toggleCheckedClasses}`}></div>
            </div>
          </label>
        )}

        {onToggleAutoSort && (
          <label className="flex items-center gap-2 cursor-pointer bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 px-3 py-1.5 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors">
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">الترتيب التلقائي</span>
            <div className="relative">
              <input 
                type="checkbox" 
                className="sr-only peer"
                checked={!disableAutoSortRequests}
                onChange={(e) => onToggleAutoSort(!e.target.checked)}
              />
              <div className="w-9 h-5 bg-slate-200 rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all dark:border-slate-600 peer-checked:bg-blue-600"></div>
            </div>
          </label>
        )}
      </div>
      
      {requests.length > 0 ? (
        <div 
            ref={tableContainerRef} 
            className="overflow-x-auto overflow-y-auto max-h-[70vh] custom-scrollbar relative"
            onScroll={(e) => {
                if (!onLoadMore || !hasMore || isLoadingMore) return;
                const target = e.currentTarget;
                if (target.scrollHeight - target.scrollTop - target.clientHeight < 50) {
                    onLoadMore();
                }
            }}
        >
            <table className="w-full text-sm text-right rtl:text-right text-slate-500 dark:text-slate-400">
                <thead className="text-xs text-slate-700 uppercase bg-slate-50/90 dark:bg-slate-800/90 dark:text-slate-400 sticky top-0 backdrop-blur-md z-20 shadow-sm">
                    <tr>
                        <th scope="col" className="px-6 py-4 font-bold border-b dark:border-slate-700">رقم الطلب</th>
                        <th scope="col" className="px-6 py-4 font-bold border-b dark:border-slate-700 min-w-[180px]">العميل</th>
                        <th scope="col" className="px-6 py-4 font-bold border-b dark:border-slate-700 sticky right-0 bg-slate-50/95 dark:bg-slate-800/95 md:static md:bg-transparent z-10 shadow-sm md:shadow-none backdrop-blur-md">السيارة</th>
                        <th scope="col" className="px-6 py-4 font-bold border-b dark:border-slate-700">نوع الفحص</th>
                        <th scope="col" className="px-6 py-4 font-bold border-b dark:border-slate-700">الحالة</th>
                        {!isWaitingTable && <th scope="col" className="px-6 py-4 font-bold border-b dark:border-slate-700">التاريخ</th>}
                        {can('view_requests_price_column') && <th scope="col" className="px-6 py-4 font-bold border-b dark:border-slate-700">السعر</th>}
                        <th scope="col" className="px-6 py-4 font-bold border-b dark:border-slate-700 text-left">إجراءات</th>
                    </tr>
                </thead>
                <tbody>
                    <AnimatePresence>
                    {displayedRequests.length > 0 ? (
                        displayedRequests.map((request) => {
                            const clientInfo = getClientInfo(request.client_id, request);
                        const carInfo = getCarInfo(request.car_id, request);
                        const creator = employees.find(e => e.id === request.employee_id);
                        const carDisplayName = carInfo.name !== 'غير معروف'
                            ? carInfo.name
                            : (request.car_snapshot
                                ? `${request.car_snapshot.make_en || request.car_snapshot.make_ar || ''} ${request.car_snapshot.model_en || request.car_snapshot.model_ar || ''} (${request.car_snapshot.year})`.trim()
                                : carInfo.name);
                        
                        // Construct search data prioritizing snapshot
                        const searchData = carInfo.raw ? carInfo : (request.car_snapshot ? {
                            name: carDisplayName,
                            raw: {
                                make: request.car_snapshot.make_en || request.car_snapshot.make_ar || '',
                                model: request.car_snapshot.model_en || request.car_snapshot.model_ar || '',
                                year: request.car_snapshot.year
                            }
                        } : carInfo);

                        const isWaitingPayment = request.status === RequestStatus.WAITING_PAYMENT || request.payment_type === PaymentType.WaitingPayment || Boolean((request as any)._isPending);
                        const inspectionType = inspectionTypes.find(t => t.id === request.inspection_type_id);
                        
                        // Row styling based on payment
                        const rowClass = getRowClasses(request);

                        // Check if client has multiple requests (history)
                        const client = clients.find(c => c.id === request.client_id);
                        const hasHistory = (client?.inspection_requests?.[0]?.count || 0) > 1;

                        // Check if car has history (same plate or VIN or car_id)
                        const car = cars.find(c => c.id === request.car_id);
                        const carPlate = (car?.plate_number || request.car_snapshot?.plate_number || '').trim();
                        const carPlateEn = (car?.plate_number_en || request.car_snapshot?.plate_number_en || '').trim();
                        const carVin = (car?.vin || request.car_snapshot?.vin || '').trim();

                        const hasValidPlate = Boolean(carPlate && carPlate !== 'بدون لوحة' && carPlate.length > 1);
                        const hasValidPlateEn = Boolean(carPlateEn && carPlateEn !== 'بدون لوحة' && carPlateEn.length > 1);
                        const hasValidVin = Boolean(carVin && carVin.length > 3);

                        const cleanP = carPlate.replace(/\s/g, '');
                        const cleanPEn = carPlateEn.replace(/\s/g, '');
                        const cleanV = carVin.replace(/\s/g, '');

                        const hasCarHistory = Boolean(
                            carsWithHistory && (
                                (request.car_id && carsWithHistory.has(request.car_id)) ||
                                (hasValidPlate && (carsWithHistory.has(carPlate) || carsWithHistory.has(cleanP))) ||
                                (hasValidPlateEn && (carsWithHistory.has(carPlateEn) || carsWithHistory.has(cleanPEn))) ||
                                (hasValidVin && (carsWithHistory.has(carVin) || carsWithHistory.has(cleanV)))
                            )
                        );

                        // Price column payment icons & suffixes
                        let paymentIcon = null;
                        if (request.payment_type === PaymentType.Cash) {
                            paymentIcon = <span title="نقدي"><Banknote className="w-3.5 h-3.5 text-emerald-500 mx-1" /></span>;
                        } else if (request.payment_type === PaymentType.Card) {
                            paymentIcon = <span title="بطاقة"><CreditCard className="w-3.5 h-3.5 text-blue-500 mx-1" /></span>;
                        } else if (request.payment_type === PaymentType.Transfer) {
                            paymentIcon = <span title="تحويل"><ArrowRightLeft className="w-3.5 h-3.5 text-amber-500 mx-1" /></span>;
                        } else if (request.payment_type === PaymentType.Split) {
                            paymentIcon = <div className="flex -space-x-1 mx-1"><Banknote className="w-3.5 h-3.5 text-emerald-500" /><CreditCard className="w-3.5 h-3.5 text-blue-500" /></div>;
                        } else if (request.payment_type === PaymentType.WaitingPayment || request.status === RequestStatus.WAITING_PAYMENT) {
                            paymentIcon = <span title="بانتظار الدفع"><Clock className="w-3.5 h-3.5 text-purple-500 mx-1 animate-pulse" /></span>;
                        } else if (request.payment_type === PaymentType.Unpaid) {
                            paymentIcon = <span title="آجل"><Clock className="w-3.5 h-3.5 text-rose-500 mx-1 animate-pulse" /></span>;
                        }

                        let priceSuffix = null;
                        if (request.payment_type === PaymentType.WaitingPayment || request.status === RequestStatus.WAITING_PAYMENT) {
                            priceSuffix = <span className="text-[10px] text-purple-600 dark:text-purple-400 font-bold bg-purple-100 dark:bg-purple-900/50 px-1.5 py-0.5 rounded mr-1">(بانتظار الدفع)</span>;
                        } else if (request.payment_type === PaymentType.Unpaid) {
                            priceSuffix = <span className="text-[10px] text-rose-600 dark:text-rose-400 font-bold bg-rose-100 dark:bg-rose-900/50 px-1.5 py-0.5 rounded mr-1">(آجل)</span>;
                        } else if (request.payment_type === PaymentType.Transfer) {
                            priceSuffix = <span className="text-[10px] text-amber-600 dark:text-amber-400 font-bold bg-amber-100 dark:bg-amber-900/50 px-1.5 py-0.5 rounded mr-1">(تحويل)</span>;
                        }

                        return (
                            <SmartRowWrapper 
                                key={request.id} 
                                request={request} 
                                client={client} 
                                car={car} 
                                initialHasClientHistory={hasHistory} 
                                initialHasCarHistory={hasCarHistory || false}
                                cacheVersion={historyCacheVersion}
                            >
                                {(lazyHasClientHistory, lazyHasCarHistory) => (
                                    <motion.tr 
                                        layout
                                        initial={{ opacity: 0 }}
                                        animate={{ opacity: 1 }}
                                        exit={{ opacity: 0 }}
                                        transition={{ 
                                            layout: { type: "spring", stiffness: 500, damping: 50, mass: 1 },
                                            opacity: { duration: 0.2 } 
                                        }}
                                        id={`request-row-${request.id}`} 
                                        className={rowClass}
                                    >
                                        <td className="px-6 py-4 whitespace-nowrap">
                                            <div className="flex items-center gap-2">
                                                {(request.reservation_id || request.payment_note?.includes('[WA-RES]')) && (
                                                    <WhatsappIcon className="w-4 h-4 text-green-500 flex-shrink-0" />
                                                )}
                                                <span className="font-bold text-slate-800 dark:text-slate-200 bg-white/50 dark:bg-black/20 px-2 py-1 rounded-md border border-slate-200 dark:border-slate-600/50">
                                                    #<HighlightText text={request.request_number} tokens={expandedSearchTokens} />
                                                </span>
                                            </div>
                                        </td>
                                        <td className={`px-6 py-4 ${isWaitingPayment ? "cursor-pointer hover:bg-amber-50/50 dark:hover:bg-amber-900/10" : ""}`} onClick={(e) => { if (isWaitingPayment) { e.stopPropagation(); openQuickEditClient(request); } }}>
                                            <div 
                                                className={`font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2 cursor-pointer transition-colors group/client ${
                                                    isWaitingPayment ? 'hover:text-amber-600 dark:hover:text-amber-400' : 'hover:text-blue-600 dark:hover:text-blue-400'
                                                }`}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (isWaitingPayment) {
                                                        openQuickEditClient(request);
                                                    } else if (client && !client.is_system_default) {
                                                        setSelectedClientForHistory(client);
                                                    } else {
                                                        const searchKey = client?.is_system_default ? 'عميل عام' : clientInfo.phone;
                                                        const url = `${window.location.origin}${window.location.pathname}?page=requests&search=${encodeURIComponent(searchKey)}`;
                                                        window.open(url, '_blank');
                                                    }
                                                }}
                                                title={isWaitingPayment ? "اضغط لتعديل بيانات العميل وحفظها أو إرسالها عبر واتساب" : (client?.is_system_default ? "عرض كل طلبات العميل العام" : "اضغط لعرض سجل طلبات العميل")}
                                            >
                                                {client?.is_system_default ? (
                                                    <span className="flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400 font-black">
                                                        <span>✨</span>
                                                        <span>عميل عام</span>
                                                    </span>
                                                ) : (
                                                    (() => {
                                                        const nameSug = !isWaitingPayment ? (request.inspection_data?.pending_name_suggestion as PendingClientNameSuggestion | undefined) : undefined;
                                                        const hasPendingSuggestion = Boolean(
                                                            nameSug &&
                                                            !nameSug.dismissed &&
                                                            nameSug.suggested_name &&
                                                            nameSug.suggested_name.trim() !== (clientInfo.name || '').trim()
                                                        );
                                                        return (
                                                            <span className="flex items-center gap-1.5 flex-wrap">
                                                                <span
                                                                    className={hasPendingSuggestion
                                                                        ? 'text-amber-700 dark:text-amber-300 font-bold drop-shadow-[0_0_8px_rgba(245,158,11,0.55)] dark:drop-shadow-[0_0_8px_rgba(251,191,36,0.65)] transition-colors'
                                                                        : ''
                                                                    }
                                                                    title={hasPendingSuggestion && nameSug
                                                                        ? `الاسم الحالي قديم — الاسم المقترح: "${nameSug.suggested_name}"`
                                                                        : undefined
                                                                    }
                                                                >
                                                                    <HighlightText text={clientInfo.name} tokens={expandedSearchTokens} />
                                                                </span>
                                                                {client && clientInfo.name !== client.name && (
                                                                    <span
                                                                        className="inline-flex items-center justify-center p-1 rounded-full bg-amber-100/90 text-amber-700 dark:bg-amber-900/35 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/50 opacity-85 group-hover/client:opacity-100 transition-opacity"
                                                                        title={`اسم وقت الطلب — الاسم الحالي للعميل: ${client.name}`}
                                                                        aria-label={`اسم وقت الطلب — الاسم الحالي للعميل: ${client.name}`}
                                                                    >
                                                                        <HistoryIcon className="w-3.5 h-3.5" />
                                                                    </span>
                                                                )}
                                                                {hasPendingSuggestion && nameSug && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            openQuickEditClient(request);
                                                                        }}
                                                                        className="inline-flex items-center justify-center p-1 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/45 dark:text-amber-300 border border-amber-300 dark:border-amber-700/60 hover:bg-amber-200 dark:hover:bg-amber-800/60 shadow-[0_0_8px_rgba(245,158,11,0.4)] transition-all"
                                                                        title={`الاسم الحالي قديم — أدخل ${nameSug.entered_by_name || 'موظف الاستقبال'} عند الإنشاء: "${nameSug.suggested_name}" — اضغط للتعديل السريع`}
                                                                        aria-label={`الاسم الحالي قديم — الاسم المقترح: ${nameSug.suggested_name}`}
                                                                    >
                                                                        <AlertTriangleIcon className="w-3.5 h-3.5" />
                                                                    </button>
                                                                )}
                                                            </span>
                                                        );
                                                    })()
                                                )}
                                                {isWaitingPayment && (
                                                    <span className="text-[10px] text-amber-600 dark:text-amber-400 opacity-60 group-hover/client:opacity-100 transition-opacity" title="تعديل سريع">
                                                        ✏️
                                                    </span>
                                                )}
                                                {lazyHasClientHistory && !client?.is_system_default && (
                                                    <span 
                                                        className="inline-flex items-center justify-center p-1 rounded-full bg-indigo-100 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800/50 opacity-80 group-hover/client:opacity-100 transition-opacity"
                                                        title="عميل سابق (لديه طلبات أخرى)"
                                                    >
                                                        <UserCheckIcon className="w-3.5 h-3.5" />
                                                    </span>
                                                )}
                                            </div>
                                            {!client?.is_system_default && (
                                                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                                                    <HighlightText text={clientInfo.phone} tokens={expandedSearchTokens} />
                                                </div>
                                            )}
                                            {(() => {
                                                const creatorName = request.inspection_data?.created_by_employee_name || creator?.name;
                                                const collectorName = request.inspection_data?.collected_by_employee_name;
                                                const hasDistinctCollector = collectorName && creatorName && collectorName !== creatorName;

                                                if (!creatorName && !collectorName) return null;

                                                return (
                                                    <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-1 flex flex-col items-start gap-0.5">
                                                        {hasDistinctCollector ? (
                                                            <>
                                                                <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400">
                                                                    <span className="text-slate-400 dark:text-slate-500">أنشئ:</span>
                                                                    <span className="font-medium text-slate-700 dark:text-slate-300 truncate max-w-[140px]">{creatorName}</span>
                                                                </div>
                                                                <div className="flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                                                                    <span className="text-emerald-700/70 dark:text-emerald-400/70">تحصيل:</span>
                                                                    <span className="truncate max-w-[140px]">{collectorName}</span>
                                                                </div>
                                                            </>
                                                        ) : (
                                                            <span>بواسطة: {creatorName || collectorName}</span>
                                                        )}
                                                    </div>
                                                );
                                            })()}
                                        </td>
                                        <td className={`px-6 py-4 sticky right-0 md:static z-10 shadow-sm md:shadow-none transition-colors duration-150 ${(request.status === RequestStatus.WAITING_PAYMENT || request.payment_type === PaymentType.WaitingPayment) ? 'bg-purple-50/60 dark:bg-purple-900/20 cursor-pointer hover:bg-purple-100/60 dark:hover:bg-purple-900/40' : request.payment_type === PaymentType.Unpaid ? 'bg-rose-50 dark:bg-rose-900/20' : request.payment_type === PaymentType.Transfer ? 'bg-amber-50 dark:bg-amber-900/20' : 'bg-white dark:bg-slate-800 group-hover:bg-slate-50 dark:group-hover:bg-slate-700/30'}`} onClick={(e) => { if (isWaitingPayment) { e.stopPropagation(); openQuickEditCar(request); } }}>
                                            <div className="flex items-center gap-2">
                                                {lazyHasCarHistory && onHistoryClick && (
                                                    <button
                                                        onClick={(e) => onHistoryClick(e, request.car_id, carDisplayName)}
                                                        className="flex items-center justify-center w-7 h-7 rounded-full bg-amber-100 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 hover:bg-amber-200 dark:hover:bg-amber-800 transition-all hover:scale-110 shadow-sm border border-amber-200 dark:border-amber-800 shrink-0"
                                                        title="فحصت لدينا سابقاً - اضغط لعرض سجل الفحص"
                                                    >
                                                        <HistoryIcon className="w-4 h-4" />
                                                    </button>
                                                )}
                                        <div>
                                            <div 
                                                className={`font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2 cursor-pointer transition-colors ${
                                                    isWaitingPayment ? 'hover:text-amber-600 dark:hover:text-amber-400' : 'hover:text-blue-600 dark:hover:text-blue-400'
                                                }`}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (isWaitingPayment) {
                                                        openQuickEditCar(request);
                                                    } else {
                                                        handleCarClick(e, searchData);
                                                    }
                                                }}
                                                title={isWaitingPayment ? "اضغط لتعديل بيانات السيارة ونوع الفحص والسعر" : "اضغط للبحث عن صور السيارة"}
                                            >
                                                <span><HighlightText text={carDisplayName} tokens={expandedSearchTokens} /></span>
                                                {isWaitingPayment && (
                                                    <span className="text-[10px] text-amber-600 dark:text-amber-400 opacity-60 hover:opacity-100 transition-opacity" title="تعديل سريع">
                                                        ✏️
                                                    </span>
                                                )}
                                                {request.report_stamps?.includes('CUSTOMER_REQUEST_INCOMPLETE') && (
                                                    <div className="relative group">
                                                        <AlertTriangleIcon className="w-5 h-5 text-red-500" />
                                                        <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 px-2 py-1 text-xs text-white bg-black/80 rounded opacity-0 group-hover:opacity-100 whitespace-nowrap pointer-events-none transition-opacity z-50">
                                                            لم يكمل الفحص
                                                        </span>
                                                    </div>
                                                )}
                                            </div>
                                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono dir-ltr">
                                                <HighlightText text={carInfo.plate} tokens={expandedSearchTokens} />
                                            </div>
                                        </div>
                                    </div>
                                </td>
                                <td className="px-6 py-4">
                                    <span 
                                        className={`text-sm font-bold ${!inspectionType?.color ? getTypeGlowColor(inspectionType?.name || 'غير معروف') : ''}`}
                                        style={inspectionType?.color ? { 
                                            color: inspectionType.color,
                                            filter: `drop-shadow(0 0 6px ${inspectionType.color}99)`
                                        } : {}}
                                    >
                                        {inspectionType?.name || 'غير معروف'}
                                    </span>
                                </td>
                                 <td className="px-6 py-4">
                                    <StatusBadge status={request.status} />
                                </td>
                                {!isWaitingTable && (
                                    (() => {
                                        const reqDate = new Date(request.created_at);
                                        const busDate = new Date(reqDate);
                                        if (busDate.getHours() < 4) busDate.setDate(busDate.getDate() - 1);
                                        return (
                                        <td className="px-6 py-4">
                                            <div className="text-slate-700 dark:text-slate-300">
                                                {busDate.toLocaleDateString('en-GB')}
                                            </div>
                                            <div className="text-[10px] text-slate-500 dark:text-slate-400 font-bold mt-0.5">
                                                {busDate.toLocaleDateString('ar-SA', { weekday: 'long' })}
                                            </div>
                                            <div className="text-xs text-slate-400 dark:text-slate-500 mt-0.5" dir="ltr">
                                                {reqDate.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}
                                            </div>
                                        </td>
                                        );
                                    })()
                                )}
                                {can('view_requests_price_column') &&
                                     <td className="px-6 py-4">
                                        <div className="relative">
                                            <div 
                                                className={`flex items-center gap-1 font-bold text-slate-800 dark:text-slate-200 ${can('add_broker_commission') && !isWaitingPayment ? 'cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-700/50' : 'cursor-default'} p-1.5 rounded-lg transition-colors group/price`}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (isWaitingPayment || !can('add_broker_commission')) return;
                                                    setActiveBrokerMenuId(activeBrokerMenuId === request.id ? null : request.id);
                                                }}
                                                title={can('add_broker_commission') && !isWaitingPayment ? "اضغط لتعيين سمسار سريع" : ""}
                                            >
                                                <div className="flex flex-col">
                                                    <div className="flex items-center gap-1">
                                                        {request.price.toLocaleString('en-US')} 
                                                        <span className="text-xs font-normal text-slate-500">ريال</span>
                                                        {paymentIcon}
                                                        {priceSuffix}
                                                    </div>
                                                    {request.broker?.id && (
                                                        <div className="flex items-center gap-1 text-[10px] text-blue-600 dark:text-blue-400 font-black mt-0.5">
                                                            <UserCheckIcon className="w-2.5 h-2.5" />
                                                            <span>{brokers.find(b => b.id === request.broker?.id)?.name || 'سمسار'}</span>
                                                        </div>
                                                    )}
                                                </div>
                                                
                                                {!isWaitingPayment && can('add_broker_commission') && (
                                                    <div className="opacity-0 group-hover/price:opacity-100 transition-opacity ml-1">
                                                        <ChevronDownIcon className="w-3 h-3 text-slate-400" />
                                                    </div>
                                                )}
                                                
                                                {request.payment_note && (
                                                    <div className="relative group/tooltip flex items-center justify-center cursor-help mx-1">
                                                        <InfoIcon className="w-4 h-4 text-slate-400 hover:text-blue-500 transition-colors" />
                                                        <div className="absolute bottom-full right-1/2 translate-x-[50%] mb-2 w-max max-w-[200px] p-2 bg-slate-900 text-white font-normal text-xs rounded shadow-lg opacity-0 invisible group-hover/tooltip:opacity-100 group-hover/tooltip:visible transition-all z-50 pointer-events-none whitespace-pre-wrap text-center leading-relaxed">
                                                            {request.payment_note}
                                                            <div className="absolute top-full right-1/2 translate-x-[50%] border-[5px] border-transparent border-t-slate-900"></div>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>

                                            {/* Quick Broker Menu */}
                                            <AnimatePresence>
                                                {activeBrokerMenuId === request.id && !isWaitingPayment && (
                                                    <motion.div
                                                        ref={brokerMenuRef}
                                                        initial={{ opacity: 0, scale: 0.95, y: -10 }}
                                                        animate={{ opacity: 1, scale: 1, y: 0 }}
                                                        exit={{ opacity: 0, scale: 0.95, y: -10 }}
                                                        className="absolute top-full right-0 mt-2 w-64 bg-white dark:bg-slate-800 rounded-2xl shadow-2xl border border-slate-100 dark:border-slate-700 z-[100] overflow-hidden"
                                                        onClick={(e) => e.stopPropagation()}
                                                    >
                                                        <div className="p-3 border-b border-slate-50 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 flex items-center justify-between">
                                                            <span className="text-xs font-black text-slate-500">إدارة السمسار</span>
                                                            <button 
                                                                onClick={() => setActiveBrokerMenuId(null)}
                                                                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                                                            >
                                                                <XIcon className="w-3.5 h-3.5" />
                                                            </button>
                                                        </div>
                                                        <div className="p-2 space-y-2">
                                                            {!tempSelectedBrokerId ? (
                                                                <>
                                                                    <div className="relative mb-2">
                                                                        <SearchIcon className="absolute right-2 top-2 w-3.5 h-3.5 text-slate-400" />
                                                                        <input 
                                                                            type="text"
                                                                            placeholder="ابحث باسم أو هاتف السمسار..."
                                                                            value={brokerSearchTerm}
                                                                            onChange={(e) => setBrokerSearchTerm(e.target.value)}
                                                                            className="w-full pr-7 pl-3 py-1.5 text-xs border border-slate-200 dark:border-slate-600 rounded-lg bg-slate-50 dark:bg-slate-700 focus:ring-2 focus:ring-blue-500 transition-all"
                                                                            autoFocus
                                                                        />
                                                                    </div>
                                                                    <div className="max-h-48 overflow-y-auto custom-scrollbar space-y-1">
                                                                        {request.broker?.id && (
                                                                            <button
                                                                                onClick={() => handleQuickAssignBroker(request, null)}
                                                                                className="w-full text-right px-3 py-2 text-[11px] font-bold rounded-lg text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition-all flex items-center gap-2"
                                                                            >
                                                                                <UserXIcon className="w-3.5 h-3.5" />
                                                                                إزالة السمسار
                                                                            </button>
                                                                        )}
                                                                        {filteredBrokersForMenu.map(broker => (
                                                                            <button
                                                                                key={broker.id}
                                                                                onClick={() => {
                                                                                    setTempSelectedBrokerId(broker.id);
                                                                                    setManualCommission(broker.default_commission || '');
                                                                                }}
                                                                                className="w-full text-right px-3 py-2 text-[11px] font-bold rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-all flex items-center justify-between gap-2"
                                                                            >
                                                                                <div className="flex items-center gap-2">
                                                                                    <UserCircleIcon className="w-3.5 h-3.5 opacity-50" />
                                                                                    <span>{broker.name}</span>
                                                                                </div>
                                                                                {request.broker?.id === broker.id && <CheckCircleIcon className="w-3.5 h-3.5 text-blue-500" />}
                                                                            </button>
                                                                        ))}
                                                                        {filteredBrokersForMenu.length === 0 && (
                                                                            <div className="p-4 text-center text-[10px] text-slate-400">لا توجد نتائج</div>
                                                                        )}
                                                                    </div>
                                                                </>
                                                            ) : (
                                                                <motion.div 
                                                                    initial={{ opacity: 0, x: 20 }}
                                                                    animate={{ opacity: 1, x: 0 }}
                                                                    className="space-y-3 p-1"
                                                                >
                                                                    <div className="text-xs font-bold text-blue-600 dark:text-blue-400 mb-1 flex items-center gap-1">
                                                                        <UserCheckIcon className="w-3.5 h-3.5" />
                                                                        {brokers.find(b => b.id === tempSelectedBrokerId)?.name}
                                                                    </div>
                                                                    <div>
                                                                        <label className="block text-[10px] text-slate-500 mb-1">حدد العمولة يدوياً (ريال)</label>
                                                                        <input 
                                                                            type="number"
                                                                            value={manualCommission}
                                                                            onChange={(e) => setManualCommission(e.target.value === '' ? '' : Number(e.target.value))}
                                                                            className="w-full p-2 text-xs border border-slate-200 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 focus:ring-2 focus:ring-blue-500"
                                                                            placeholder="0"
                                                                            autoFocus
                                                                        />
                                                                    </div>
                                                                    <div className="flex gap-2">
                                                                        <button 
                                                                            onClick={() => handleQuickAssignBroker(request, tempSelectedBrokerId, manualCommission === '' ? 0 : manualCommission)}
                                                                            className="flex-1 bg-blue-600 text-white text-xs font-bold py-2 rounded-lg hover:bg-blue-700 transition-colors"
                                                                        >
                                                                            تأكيد الربط
                                                                        </button>
                                                                        <button 
                                                                            onClick={() => setTempSelectedBrokerId(null)}
                                                                            className="px-3 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold py-2 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors"
                                                                        >
                                                                            رجوع
                                                                        </button>
                                                                    </div>
                                                                </motion.div>
                                                            )}
                                                        </div>
                                                    </motion.div>
                                                )}
                                            </AnimatePresence>
                                        </div>
                                    </td>
                                }
                                <td className="px-6 py-4 text-left">
                                    <div className="flex items-center justify-end gap-1">
                                        {isWaitingPayment ? (
                                            <>
                                                {onOpenUpdateModal && can('update_requests_data') && (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); onOpenUpdateModal(request); }}
                                                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-900/40 dark:text-blue-300 dark:hover:bg-blue-900/60 transition-all font-semibold text-xs shadow-sm border border-blue-200 dark:border-blue-800"
                                                        title="تحديث بيانات الطلب"
                                                    >
                                                        <RefreshCwIcon className="w-3.5 h-3.5" />
                                                        <span>تحديث</span>
                                                    </button>
                                                )}
                                                {onProcessPayment && can('process_payment') && (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); onProcessPayment(request); }}
                                                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-100 text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300 dark:hover:bg-emerald-900/60 transition-all font-semibold text-xs shadow-sm border border-emerald-200 dark:border-emerald-800"
                                                        title="تحصيل المبلغ وتفعيل الطلب"
                                                    >
                                                        <DollarSignIcon className="w-3.5 h-3.5" />
                                                        <span>تحصيل</span>
                                                    </button>
                                                )}
                                                {onResendWhatsApp && can('resend_whatsapp_report') && (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); onResendWhatsApp(request); }}
                                                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#25D366] text-white hover:bg-[#128C7E] transition-all font-semibold text-xs shadow-sm"
                                                        title="إرسال بيانات الدفع عبر واتساب"
                                                    >
                                                        <WhatsappIcon className="w-3.5 h-3.5" />
                                                        <span>واتساب</span>
                                                    </button>
                                                )}
                                            </>
                                        ) : (
                                            <>
                                                {onOpenUpdateModal && can('update_requests_data') && (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); onOpenUpdateModal(request); }}
                                                        className={`p-2 rounded-lg text-slate-500 hover:text-${primaryColor}-600 hover:bg-${primaryColor}-50 dark:hover:bg-${primaryColor}-900/20 transition-all`}
                                                        title="تحديث بيانات الطلب"
                                                    >
                                                        <RefreshCwIcon className="w-4 h-4" />
                                                    </button>
                                                )}

                                                {request.status === RequestStatus.COMPLETE && can('change_request_status') && (
                                                    <button
                                                        onClick={(e) => handleRevertStatus(e, request)}
                                                        className="p-2 rounded-lg text-slate-500 hover:text-orange-600 hover:bg-orange-50 dark:hover:bg-orange-900/20 transition-all"
                                                        title="إعادة فتح الطلب"
                                                    >
                                                        <UndoIcon className="w-4 h-4" />
                                                    </button>
                                                )}

                                                {can('fill_requests') && onRowClick && (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); onRowClick(request.id); }}
                                                        className="p-2 rounded-lg text-slate-500 hover:text-yellow-600 hover:bg-yellow-50 dark:hover:bg-yellow-900/20 transition-all"
                                                        title="تعبئة بيانات الفحص"
                                                    >
                                                        <EditIcon className="w-4 h-4" />
                                                    </button>
                                                )}
                                            </>
                                        )}
                                        
                                        {!isWaitingPayment && can('print_request') && (
                                            <button
                                                onClick={(e) => handleViewDraft(e, request.id)}
                                                className="p-2 rounded-lg text-slate-500 hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20 transition-all"
                                                title="عرض المسودة"
                                            >
                                                <FileTextIcon className="w-4 h-4" />
                                            </button>
                                        )}
                                        
                                        {request.payment_type === PaymentType.Unpaid && request.status !== RequestStatus.WAITING_PAYMENT && (
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    const message = `مرحباً بك عميلنا العزيز ${clientInfo.name}،\nنفيدكم بأن هناك مبلغ متبقي لدفع الفحص الخاص بكم بمقدار ${request.price} ريال.\nالرجاء السداد في أقرب وقت.\nشكراً لتعاملكم معنا.`;
                                                    
                                                    // Ensure phone starts with country code or standard prefix
                                                    let safePhone = clientInfo.phone || '';
                                                    if (safePhone.startsWith('05')) safePhone = '966' + safePhone.slice(1);
                                                    else if (!safePhone.startsWith('966')) safePhone = '966' + safePhone;
                                                    
                                                    const url = `https://wa.me/${safePhone}?text=${encodeURIComponent(message)}`;
                                                    window.open(url, '_blank');
                                                }}
                                                className="p-2 rounded-lg text-rose-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-900/20 transition-all"
                                                title="تذكير بالدفع - آجل"
                                            >
                                                <WhatsappIcon className="w-4 h-4" />
                                            </button>
                                        )}
                                        
                                        {!isWaitingPayment && can('print_request') && (
                                            <button
                                                onClick={(e) => handlePrint(e, request.id)}
                                                className="p-2 rounded-lg text-slate-500 hover:text-purple-600 hover:bg-purple-50 dark:hover:bg-purple-900/20 transition-all"
                                                title="معاينة وطباعة"
                                            >
                                                <PrinterIcon className="w-4 h-4" />
                                            </button>
                                        )}
                                        
                                        {can('delete_requests') && (
                                            <button
                                                onClick={(e) => handleDelete(e, request)}
                                                className="p-2 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-all"
                                                title="حذف الطلب"
                                            >
                                                <TrashIcon className="w-4 h-4" />
                                            </button>
                                        )}
                                    </div>
                                </td>
                            </motion.tr>
                        )}
                        </SmartRowWrapper>
                        )
                    })) : (
                        <motion.tr
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                        >
                            <td colSpan={can('view_requests_price_column') ? (isWaitingTable ? 7 : 8) : (isWaitingTable ? 6 : 7)} className="p-8 text-center text-slate-500 dark:text-slate-400">
                                لا توجد طلبات تطابق نوع الدفع المحدد.
                            </td>
                        </motion.tr>
                    )}
                    </AnimatePresence>
                </tbody>
            </table>
            {hasMore && (
                <div onClick={() => onLoadMore && onLoadMore()} className="text-center py-4 border-t border-slate-100 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-700/50 transition-colors">
                    {isLoadingMore ? (
                        <RefreshCwIcon className="w-6 h-6 animate-spin text-blue-500 mx-auto" />
                    ) : (
                        <span className="text-sm text-blue-500 dark:text-blue-400 font-medium">اضغط هنا أو قم بالتمرير لأسفل لتحميل المزيد...</span>
                    )}
                </div>
            )}
        </div>
      ) : (
         <div className="p-12 text-center flex flex-col items-center justify-center text-slate-400 dark:text-slate-500">
            <div className="bg-slate-100 dark:bg-slate-800 p-4 rounded-full mb-3">
                <FileTextIcon className="w-8 h-8 opacity-50" />
            </div>
            <p className="font-medium">لا توجد طلبات لعرضها.</p>
         </div>
      )}

      {/* Car Search Modal - Removed */}
      
      {isLoading && (
        <div className="absolute inset-0 bg-white/50 dark:bg-slate-900/50 backdrop-blur-sm flex items-center justify-center z-50">
            <div className="flex flex-col items-center gap-3 bg-white dark:bg-slate-800 p-6 rounded-2xl shadow-xl border border-slate-100 dark:border-slate-700">
                <RefreshCwIcon className="w-8 h-8 text-blue-600 animate-spin" />
                <span className="text-sm font-medium text-slate-600 dark:text-slate-300">جاري البحث...</span>
            </div>
        </div>
      )}

      <ClientHistoryModal 
        isOpen={!!selectedClientForHistory} 
        client={selectedClientForHistory} 
        onClose={() => setSelectedClientForHistory(null)} 
      />

      {/* Quick Edit Client Modal */}
      {clientModalRequest && (() => {
        const isModalWaiting =
          clientModalRequest.status === RequestStatus.WAITING_PAYMENT ||
          clientModalRequest.payment_type === PaymentType.WaitingPayment ||
          Boolean((clientModalRequest as any)._isPending);
        return (
        <Modal
          isOpen={!!clientModalRequest}
          onClose={() => !isSavingClient && setClientModalRequest(null)}
          title={`تعديل بيانات العميل — طلب #${clientModalRequest.request_number}`}
          size="md"
        >
          <div className="space-y-4">
            {isModalWaiting && (
              <div className="p-2.5 bg-amber-50 dark:bg-amber-900/20 rounded-xl border border-amber-200/60 dark:border-amber-800/40 text-xs text-amber-800 dark:text-amber-300 font-medium">
                💡 يمكنك تعديل بيانات العميل مباشرة، واختيار "حفظ وإرسال وتساب" لإرسال رسالة تذكير بالدفع إلى الرقم الجديد فوراً.
              </div>
            )}

            {(() => {
              const modalSug = clientModalRequest.inspection_data?.pending_name_suggestion as PendingClientNameSuggestion | undefined;
              const showModalSug = Boolean(
                modalSug &&
                !modalSug.dismissed &&
                !dismissedModalSuggestion &&
                modalSug.suggested_name &&
                modalSug.suggested_name.trim() !== editClientName.trim()
              );
              if (!showModalSug || !modalSug) return null;
              return (
                <div className="p-2.5 bg-amber-50 dark:bg-amber-950/35 rounded-xl border border-amber-300 dark:border-amber-700/60 text-xs">
                  <div className="flex items-start gap-2">
                    <AlertTriangleIcon className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="flex-1">
                      <p className="font-bold text-amber-900 dark:text-amber-200">
                        الاسم الحالي قديم — أدخل {modalSug.entered_by_name || 'موظف الاستقبال'} عند الإنشاء:{' '}
                        <span className="underline decoration-amber-500 underline-offset-2 font-extrabold">
                          {modalSug.suggested_name}
                        </span>
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <button
                          type="button"
                          onClick={() => setEditClientName(modalSug.suggested_name)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-amber-600 hover:bg-amber-700 text-white transition-colors"
                        >
                          اعتماد الاسم: {modalSug.suggested_name}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDismissedModalSuggestion(true)}
                          className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-white/80 hover:bg-white dark:bg-slate-800 dark:hover:bg-slate-700 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 transition-colors"
                        >
                          تجاهل التلميح
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                اسم العميل <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={editClientName}
                onChange={(e) => setEditClientName(e.target.value)}
                className="w-full p-2.5 text-sm font-semibold border rounded-xl bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-600 focus:ring-2 focus:ring-blue-500"
                placeholder="أدخل اسم العميل"
                disabled={isSavingClient}
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                رقم هاتف العميل <span className="text-red-500">*</span>
              </label>
              <SmartPhoneInput
                value={editClientPhone}
                onChange={(val) => setEditClientPhone(val)}
                disabled={isSavingClient}
                className="w-full !h-[48px]"
              />
            </div>

            <div className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-slate-100 dark:border-slate-700">
              {isModalWaiting ? (
                <>
                  <button
                    type="button"
                    disabled={isSavingClient}
                    onClick={() => handleSaveClient(true)}
                    className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md transition-all disabled:opacity-50"
                  >
                    <WhatsappIcon className="w-4 h-4" />
                    <span>{isSavingClient ? 'جاري الحفظ...' : 'حفظ وإرسال وتساب'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSavingClient}
                    onClick={() => handleSaveClient(false)}
                    className="py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-sm transition-all disabled:opacity-50"
                  >
                    حفظ فقط
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={isSavingClient}
                  onClick={() => handleSaveClient(false)}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-sm transition-all disabled:opacity-50"
                >
                  {isSavingClient ? 'جاري الحفظ...' : 'حفظ التعديل'}
                </button>
              )}
              <button
                type="button"
                disabled={isSavingClient}
                onClick={() => setClientModalRequest(null)}
                className="py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold text-sm transition-all"
              >
                إلغاء
              </button>
            </div>
          </div>
        </Modal>
        );
      })()}

      {/* Quick Edit Car & Inspection Modal for Waiting Payment */}
      {carModalRequest && (
        <Modal
          isOpen={!!carModalRequest}
          onClose={() => !isSavingCar && setCarModalRequest(null)}
          title={`تعديل بيانات السيارة والفحص — طلب #${carModalRequest.request_number}`}
          size="lg"
        >
          <div className="space-y-4">
            <div className="p-2.5 bg-blue-50 dark:bg-blue-900/20 rounded-xl border border-blue-200/60 dark:border-blue-800/40 text-xs text-blue-800 dark:text-blue-300 font-medium">
              🚗 تعديل سريع لبيانات السيارة وسنة الصنع واللوحة، ونوع الفحص والسعر للطلب بانتظار الدفع.
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* 1. Searchable Make */}
              <div className="relative">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  الشركة المصنعة <span className="text-blue-500 font-normal">(قابلة للبحث)</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={makeSearchTerm}
                    onChange={(e) => {
                      setMakeSearchTerm(e.target.value);
                      setIsMakeDropdownOpen(true);
                      setEditMakeNameAr(e.target.value);
                    }}
                    onFocus={() => setIsMakeDropdownOpen(true)}
                    onBlur={() => setTimeout(() => setIsMakeDropdownOpen(false), 200)}
                    placeholder="ابحث عن الشركة أو اكتب اسمها..."
                    disabled={isSavingCar}
                    className="w-full p-2.5 text-sm font-semibold border rounded-xl bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-600 focus:ring-2 focus:ring-blue-500 pl-8"
                  />
                  <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-slate-400">
                    <SearchIcon className="w-4 h-4" />
                  </div>
                </div>
                {isMakeDropdownOpen && filteredMakesForEdit.length > 0 && (
                  <div className="absolute z-50 w-full mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700">
                    {filteredMakesForEdit.map(m => (
                      <div
                        key={m.id}
                        onMouseDown={() => {
                          setEditMakeId(m.id);
                          setEditMakeNameAr(m.name_ar || '');
                          setEditMakeNameEn(m.name_en || '');
                          setMakeSearchTerm(`${m.name_ar} (${m.name_en || ''})`.trim());
                          setIsMakeDropdownOpen(false);
                          setEditModelId('');
                          setEditModelNameAr('');
                          setEditModelNameEn('');
                          setModelSearchTerm('');
                          fetchCarModelsByMake(m.id);
                        }}
                        className="p-2.5 text-xs font-semibold cursor-pointer hover:bg-blue-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 flex items-center justify-between"
                      >
                        <span>{m.name_ar}</span>
                        <span className="text-[11px] text-slate-400 font-mono" dir="ltr">{m.name_en}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. Searchable Model */}
              <div className="relative">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  الموديل <span className="text-blue-500 font-normal">(قابل للبحث)</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={modelSearchTerm}
                    onChange={(e) => {
                      setModelSearchTerm(e.target.value);
                      setIsModelDropdownOpen(true);
                      setEditModelNameAr(e.target.value);
                    }}
                    onFocus={() => setIsModelDropdownOpen(true)}
                    onBlur={() => setTimeout(() => setIsModelDropdownOpen(false), 200)}
                    placeholder="ابحث عن الموديل أو اكتب اسمه..."
                    disabled={isSavingCar}
                    className="w-full p-2.5 text-sm font-semibold border rounded-xl bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-600 focus:ring-2 focus:ring-blue-500 pl-8"
                  />
                  <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-slate-400">
                    <SearchIcon className="w-4 h-4" />
                  </div>
                </div>
                {isModelDropdownOpen && filteredModelsForEdit.length > 0 && (
                  <div className="absolute z-50 w-full mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700">
                    {filteredModelsForEdit.map(mdl => (
                      <div
                        key={mdl.id}
                        onMouseDown={() => {
                          setEditModelId(mdl.id);
                          setEditModelNameAr(mdl.name_ar || '');
                          setEditModelNameEn(mdl.name_en || '');
                          setModelSearchTerm(`${mdl.name_ar} (${mdl.name_en || ''})`.trim());
                          setIsModelDropdownOpen(false);
                        }}
                        className="p-2.5 text-xs font-semibold cursor-pointer hover:bg-blue-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 flex items-center justify-between"
                      >
                        <span>{mdl.name_ar}</span>
                        <span className="text-[11px] text-slate-400 font-mono" dir="ltr">{mdl.name_en}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100 dark:border-slate-700">
              {/* 3. Year */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">سنة الصنع</label>
                <input
                  type="number"
                  value={editYear || ''}
                  onChange={(e) => setEditYear(Number(e.target.value))}
                  disabled={isSavingCar}
                  className="w-full p-2.5 text-sm font-semibold border rounded-xl bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-600 focus:ring-2 focus:ring-blue-500"
                  placeholder="2024"
                />
              </div>

              {/* 4. Searchable Inspection Type */}
              <div className="relative">
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  نوع الفحص <span className="text-blue-500 font-normal">(قابل للبحث)</span>
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={inspectionSearchTerm}
                    onChange={(e) => {
                      setInspectionSearchTerm(e.target.value);
                      setIsInspectionDropdownOpen(true);
                    }}
                    onFocus={() => setIsInspectionDropdownOpen(true)}
                    onBlur={() => setTimeout(() => setIsInspectionDropdownOpen(false), 200)}
                    placeholder="ابحث عن نوع الفحص..."
                    disabled={isSavingCar}
                    className="w-full p-2.5 text-sm font-semibold border rounded-xl bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-600 focus:ring-2 focus:ring-blue-500 pl-8"
                  />
                  <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none text-slate-400">
                    <SearchIcon className="w-4 h-4" />
                  </div>
                </div>
                {isInspectionDropdownOpen && filteredInspectionsForEdit.length > 0 && (
                  <div className="absolute z-50 w-full mt-1 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700">
                    {filteredInspectionsForEdit.map(t => (
                      <div
                        key={t.id}
                        onMouseDown={() => {
                          setEditInspectionTypeId(t.id);
                          setInspectionSearchTerm(`${t.name} (${t.price} ريال)`);
                          if (t.price) {
                            setEditPrice(t.price);
                          }
                          setIsInspectionDropdownOpen(false);
                        }}
                        className={`p-2.5 text-xs font-semibold cursor-pointer transition flex items-center justify-between ${
                          editInspectionTypeId === t.id 
                            ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-900 dark:text-blue-200 font-bold' 
                            : 'hover:bg-blue-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        <span>{t.name}</span>
                        <span className="text-[11px] font-bold text-green-600 dark:text-green-400 font-mono">
                          {t.price} ريال
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 5. Price */}
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">السعر المطلوب (ريال)</label>
                <input
                  type="number"
                  value={editPrice || ''}
                  onChange={(e) => setEditPrice(Math.max(0, Number(e.target.value)))}
                  disabled={isSavingCar}
                  className="w-full p-2.5 text-sm font-bold text-green-700 dark:text-green-400 border rounded-xl bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 focus:ring-2 focus:ring-green-500"
                  placeholder="السعر"
                />
              </div>
            </div>

            <div className="flex gap-2 pt-3 border-t border-slate-100 dark:border-slate-700">
              <button
                type="button"
                disabled={isSavingCar}
                onClick={handleSaveCar}
                className="flex-1 py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md transition-all disabled:opacity-50"
              >
                {isSavingCar ? 'جاري الحفظ...' : 'حفظ التعديلات'}
              </button>
              <button
                type="button"
                disabled={isSavingCar}
                onClick={() => setCarModalRequest(null)}
                className="py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold text-sm transition-all"
              >
                إلغاء
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
});

export default RequestTable;
