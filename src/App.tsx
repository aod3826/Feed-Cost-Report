/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useMemo, useEffect } from 'react';
import { 
  Plus, 
  Trash2, 
  Calculator, 
  Scale, 
  Package, 
  Coins, 
  Info,
  ChevronRight,
  TrendingDown,
  Download,
  FileText,
  Minus,
  LogIn,
  LogOut,
  Save
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { auth, db, loginWithGoogle, logout, handleFirestoreError, OperationType } from './lib/firebase';
import { onAuthStateChanged, User } from 'firebase/auth';
import { collection, query, where, onSnapshot, doc, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';

interface Material {
  id: string;
  name: string;
  category: string;
  weightPerBag: number;
  pricePerBag: number;
  usageUnit: 'bag' | 'kg';
}

interface Ingredient extends Material {
  usageAmount: number;
}

interface RecipeHistory {
  id: string;
  date?: string;
  createdAt?: any;
  name: string;
  totalWeight: number;
  totalCost: number;
  costPerKg: number;
  categoryBreakdown: Record<string, number>;
  ingredients?: Ingredient[];
}

const INITIAL_SAVED_INGREDIENTS = {
  'วัตถุดิบหลัก': ['ข้าวโพดบด', 'รำละเอียด', 'กากถั่วเหลือง', 'ปลาป่น', 'ปลายข้าว', 'มันสำปะหลัง'],
  'วิตามิน/อาหารเสริม': ['One-Mix (วัน-มิกซ์)', 'วันฟรีมิกซ์', 'Z-MIN (ซี-มิน)', 'Prolac More (โปรแลค มอร์)', 'เกลือ'],
  'กลุ่มยา': ['ไซลีน โมโนไฮโดรคลอ', 'แอสไทมูลิน 10']
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [dbMaterials, setDbMaterials] = useState<Material[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>(() => {
    try {
      const saved = localStorage.getItem('active_ingredients');
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });
  const [history, setHistory] = useState<RecipeHistory[]>([]);
  const [savedCategories, setSavedCategories] = useState<Record<string, string[]>>(() => {
    try {
      const saved = localStorage.getItem('active_categories');
      return saved ? JSON.parse(saved) : INITIAL_SAVED_INGREDIENTS;
    } catch { return INITIAL_SAVED_INGREDIENTS; }
  });
  const [newName, setNewName] = useState('');
  const [newWeight, setNewWeight] = useState<string>('');
  const [newUsageAmount, setNewUsageAmount] = useState<string>('');
  const [newUsageUnit, setNewUsageUnit] = useState<'bag' | 'kg'>('bag');
  const [newPrice, setNewPrice] = useState<string>('');
  const [newCategory, setNewCategory] = useState<string>('วัตถุดิบหลัก');
  const [recipeName, setRecipeName] = useState(() => localStorage.getItem('active_recipe_name') || 'สูตรหมูเล็ก');
  const [activeRecipeId, setActiveRecipeId] = useState<string | null>(() => localStorage.getItem('active_recipe_id') || null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [isGeneratingPDF, setIsGeneratingPDF] = useState(false);

  useEffect(() => {
    localStorage.setItem('active_ingredients', JSON.stringify(ingredients));
  }, [ingredients]);

  useEffect(() => {
    localStorage.setItem('active_categories', JSON.stringify(savedCategories));
  }, [savedCategories]);

  useEffect(() => {
    localStorage.setItem('active_recipe_name', recipeName);
  }, [recipeName]);

  useEffect(() => {
    if (activeRecipeId) {
      localStorage.setItem('active_recipe_id', activeRecipeId);
    } else {
      localStorage.removeItem('active_recipe_id');
    }
  }, [activeRecipeId]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      if (!currentUser) {
        setDbMaterials([]);
        setHistory([]);
      }
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'materials'), where('userId', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const mats: Material[] = [];
      snapshot.forEach(doc => mats.push({ id: doc.id, ...doc.data() } as Material));
      setDbMaterials(mats);
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, 'materials');
    });
    return () => unsubscribe();
  }, [user]);

  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, 'recipes'), where('userId', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const recs: RecipeHistory[] = [];
      snapshot.forEach(doc => recs.push({ id: doc.id, ...doc.data() } as RecipeHistory));
      setHistory(recs.sort((a,b) => {
        const timeA = a.createdAt?.toMillis ? a.createdAt.toMillis() : new Date(a.date || 0).getTime();
        const timeB = b.createdAt?.toMillis ? b.createdAt.toMillis() : new Date(b.date || 0).getTime();
        return timeB - timeA;
      }));
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, 'recipes');
    });
    return () => unsubscribe();
  }, [user]);

  useEffect(() => {
    if (newCategory === 'วิตามิน/อาหารเสริม' || newCategory === 'กลุ่มยา') {
      setNewUsageUnit('kg');
    } else {
      setNewUsageUnit('bag');
    }
  }, [newCategory]);

  const addIngredient = async () => {
    if (!newName || !newWeight || !newUsageAmount) return;
    
    const newMaterial: Material = {
      id: crypto.randomUUID(),
      name: newName,
      weightPerBag: parseFloat(newWeight) || 0,
      usageUnit: newUsageUnit,
      pricePerBag: parseFloat(newPrice) || 0,
      category: newCategory
    };

    if (user) {
      try {
        await setDoc(doc(db, 'materials', newMaterial.id), {
          ...newMaterial,
          userId: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, 'materials');
      }
    }

    const newItem: Ingredient = {
      ...newMaterial,
      usageAmount: parseFloat(newUsageAmount) || 0,
    };

    setIngredients([...ingredients, newItem]);
    
    // Add to specific category if it's a new name
    const allNames = Object.values(savedCategories).flat();
    if (!allNames.includes(newName)) {
      setSavedCategories(prev => ({
        ...prev,
        [newCategory]: Array.from(new Set([newName, ...(prev[newCategory] || [])])).slice(0, 15)
      }));
    } else if (!savedCategories[newCategory]) {
      setSavedCategories(prev => ({
        ...prev,
        [newCategory]: []
      }));
    }

    setNewName('');
    setNewWeight('');
    setNewUsageAmount('');
    setNewPrice('');
    setIsModalOpen(false);
  };

  const removeIngredient = (id: string) => {
    setIngredients(ingredients.filter(item => item.id !== id));
  };

  const updateIngredientUsage = (id: string, delta: number) => {
    setIngredients(prev => prev.map(item => {
      if (item.id === id) {
        const step = item.usageUnit === 'kg' ? 0.5 : 1;
        const newUsage = Math.max(0, item.usageAmount + (delta * step));
        return { ...item, usageAmount: newUsage };
      }
      return item;
    }));
  };

  const updateIngredientPrice = async (id: string, newPrice: number) => {
    setIngredients(prev => prev.map(item => item.id === id ? { ...item, pricePerBag: newPrice } : item));
    if (user) {
      try {
        await updateDoc(doc(db, 'materials', id), {
          pricePerBag: newPrice,
          updatedAt: serverTimestamp()
        });
      } catch (error) {
        // Just log it or handle
        console.error("Failed to update price in db", error);
      }
    }
  };

  const updateRecipe = async () => {
    if (!activeRecipeId || ingredients.length === 0 || !user) return;
    try {
      await updateDoc(doc(db, 'recipes', activeRecipeId), {
        name: recipeName || `สูตร_${(history.length + 1).toString().padStart(2, '0')}`,
        totalWeight: totals.weight,
        totalCost: totals.cost,
        costPerKg: totals.costPerKg,
        categoryBreakdown: totals.byCategory,
        ingredients: ingredients,
      });
      alert('อัปเดตสูตรสำเร็จ');
    } catch (error) {
      alert('เกิดข้อผิดพลาดในการอัปเดตข้อมูล');
      handleFirestoreError(error, OperationType.UPDATE, 'recipes');
    }
  };

  const saveRecipeAsNew = async () => {
    if (ingredients.length === 0) return;
    
    const newRecordId = crypto.randomUUID();
    const newRecordDate = new Date().toLocaleString('th-TH');
    
    if (user) {
      try {
        await setDoc(doc(db, 'recipes', newRecordId), {
          userId: user.uid,
          name: recipeName || `สูตร_${(history.length + 1).toString().padStart(2, '0')}`,
          createdAt: serverTimestamp(),
          totalWeight: totals.weight,
          totalCost: totals.cost,
          costPerKg: totals.costPerKg,
          categoryBreakdown: totals.byCategory,
          ingredients: ingredients
        });
        setActiveRecipeId(newRecordId);
        alert('บันทึกเป็นสูตรใหม่สำเร็จ');
      } catch (error) {
         alert('เกิดข้อผิดพลาดในการบันทึกข้อมูล');
         handleFirestoreError(error, OperationType.CREATE, 'recipes');
      }
    } else {
      const newRecord: RecipeHistory = {
        id: newRecordId,
        date: newRecordDate,
        name: recipeName || `สูตร_${(history.length + 1).toString().padStart(2, '0')}`,
        totalWeight: totals.weight,
        totalCost: totals.cost,
        costPerKg: totals.costPerKg,
        categoryBreakdown: totals.byCategory,
        ingredients: ingredients
      };

      setHistory([newRecord, ...history]);
      setActiveRecipeId(newRecord.id);
      alert('บันทึกสูตรใหม่สำเร็จ');
    }
  };

  const clearTable = () => {
    setIngredients([]);
    setRecipeName('');
    setActiveRecipeId(null);
  };


  const totals = useMemo(() => {
    let totalWeight = 0;
    let totalCost = 0;
    let totalBags = 0;
    const byCategory: Record<string, number> = {};

    ingredients.forEach(item => {
      let itemWeight = 0;
      let itemCost = 0;
      const weightPerBag = item.weightPerBag || 1;

      if (item.usageUnit === 'kg') {
        itemWeight = item.usageAmount;
        itemCost = (item.pricePerBag / weightPerBag) * item.usageAmount;
      } else {
        itemWeight = item.weightPerBag * item.usageAmount;
        itemCost = item.pricePerBag * item.usageAmount;
      }

      totalWeight += itemWeight;
      totalCost += itemCost;
      if (item.usageUnit === 'bag') {
        totalBags += item.usageAmount;
      }
      
      byCategory[item.category] = (byCategory[item.category] || 0) + itemCost;
    });

    const costPerKg = totalWeight > 0 ? totalCost / totalWeight : 0;

    return {
      weight: totalWeight,
      cost: totalCost,
      costPerKg,
      bags: totalBags,
      byCategory
    };
  }, [ingredients]);

  const downloadCSV = () => {
    if (ingredients.length === 0) return;

    const bom = '\uFEFF';
    const rows: string[] = [];

    // Helper function to safely escape strings for CSV format
    const escape = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;

    // 1. Report Header Section
    rows.push([escape('ฟาร์ม / หน่วยงาน:'), escape('.....................................................')].join(','));
    rows.push([escape('รายงาน:'), escape('สรุปวิเคราะห์ต้นทุนอาหารสัตว์ (Feed Cost Matrix Report)')].join(','));
    rows.push([escape('ชื่อสูตรอาหาร:'), escape(recipeName || 'ไม่ระบุ')].join(','));
    rows.push([escape('วันที่และเวลาประมวลผล:'), escape(new Date().toLocaleString('th-TH'))].join(','));
    rows.push([escape('ระบบประมวลผล:'), escape('Feed Cost Matrix v1.0')].join(','));
    rows.push('');

    // 2. Ingredients Section
    rows.push(escape('=== ส่วนที่ 1: รายการวัตถุดิบในสูตรอาหาร (INGREDIENTS DETAILS) ==='));
    rows.push([
      escape('ลำดับ'),
      escape('หมวดหมู่'),
      escape('ชื่อวัตถุดิบ (Ingredient)'),
      escape('น้ำหนักต่อบรรจุภัณฑ์/กิโลกรัม'),
      escape('ราคาต่อบรรจุภัณฑ์ (บาท)'),
      escape('ปริมาณที่ใช้'),
      escape('หน่วย'),
      escape('น้ำหนักที่ได้ (กก.)'),
      escape('ต้นทุนรวม (บาท)')
    ].join(','));

    // Table Body
    ingredients.forEach((item, idx) => {
      const weightPerBag = item.weightPerBag || 1;
      const totalWeight = item.usageUnit === 'kg' ? item.usageAmount : (item.weightPerBag * item.usageAmount);
      const totalCost = item.usageUnit === 'kg' ? (item.pricePerBag / weightPerBag) * item.usageAmount : item.pricePerBag * item.usageAmount;

      rows.push([
        escape(idx + 1),
        escape(item.category),
        escape(item.name),
        escape(item.weightPerBag.toFixed(2)),
        escape(item.pricePerBag.toFixed(2)),
        escape(item.usageAmount.toFixed(4)), // Use 4 decimals for precision in small meds
        escape(item.usageUnit === 'kg' ? 'กิโลกรัม' : 'กระสอบ'),
        escape(totalWeight.toFixed(2)),
        escape(totalCost.toFixed(2))
      ].join(','));
    });

    rows.push('');

    // 3. Calculation Summary Section
    rows.push(escape('=== ส่วนที่ 2: สรุปข้อมูลภาพรวม (EXECUTIVE SUMMARY) ==='));
    rows.push([escape('รายการ'), escape(''), escape('จำนวน'), escape('หน่วย')].join(','));
    rows.push([escape('ปริมาณน้ำหนักรวมทั้งหมด (Total Weight)'), escape(''), escape(totals.weight.toFixed(2)), escape('กิโลกรัม')].join(','));
    rows.push([escape('ต้นทุนรวมทั้งหมด (Total Cost)'), escape(''), escape(totals.cost.toFixed(2)), escape('บาท')].join(','));
    rows.push([escape('ต้นทุนเฉลี่ยต่อกิโลกรัม (Cost per KG)'), escape(''), escape(totals.costPerKg.toFixed(2)), escape('บาท / กิโลกรัม')].join(','));

    rows.push('');

    // 4. Cost Breakdown Section
    rows.push(escape('=== ส่วนที่ 3: สัดส่วนต้นทุนแยกตามหมวดหมู่ (COST BREAKDOWN) ==='));
    rows.push([escape('หมวดหมู่'), escape(''), escape('มูลค่าต้นทุน (บาท)'), escape('สัดส่วนต้นทุน (%)')].join(','));
    
    (Object.entries(totals.byCategory) as [string, number][]).forEach(([cat, cost]) => {
      const percentage = (cost / totals.cost) * 100 || 0;
      rows.push([
        escape(cat),
        escape(''),
        escape(cost.toFixed(2)),
        escape(percentage.toFixed(2) + '%')
      ].join(','));
    });

    rows.push('');
    rows.push(escape('*** สิ้นสุดรายงาน / End of Report ***'));

    const csvContent = bom + rows.join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    
    // Add timestamp to filename
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    link.href = url;
    link.setAttribute('download', `${recipeName || 'สูตรอาหาร'}_${timestamp}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const downloadPDF = async () => {
    if (ingredients.length === 0) return;
    setIsGeneratingPDF(true);

    setTimeout(async () => {
      try {
        const element = document.getElementById('pdf-report-container');
        if (!element) return;

        // Ensure it's not display none but kept off-screen
        element.style.display = 'block';

        const canvas = await html2canvas(element, {
          scale: 2, // high res
          logging: false,
          useCORS: true,
          backgroundColor: '#ffffff'
        });

        element.style.display = 'none';

        const imgData = canvas.toDataURL('image/jpeg', 1.0);
        const pdf = new jsPDF({
          orientation: 'portrait',
          unit: 'mm',
          format: 'a4'
        });

        const pdfWidth = pdf.internal.pageSize.getWidth();
        const pdfHeight = (canvas.height * pdfWidth) / canvas.width;

        pdf.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight);
        
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        pdf.save(`${recipeName || 'สูตรอาหาร'}_${timestamp}.pdf`);
      } catch (err) {
        console.error("Error generating PDF", err);
      } finally {
        setIsGeneratingPDF(false);
      }
    }, 500); // 500ms delay to allow DOM render
  };

  return (
    <div className="h-[100dvh] w-full flex flex-col overflow-hidden border-4 md:border-8 lg:border-[12px] border-[#141414] bg-[#E4E3E0] font-sans text-[#141414]">
      {/* Header */}
      <header className="border-b border-[#141414] p-4 md:p-6 flex flex-col lg:flex-row justify-between items-center bg-[#f0f0ee] gap-4 shrink-0">
        <div className="text-center lg:text-left w-full lg:w-auto">
          <h1 className="text-xl md:text-2xl font-bold tracking-tighter uppercase italic font-serif">Feed Cost Matrix v1.0</h1>
          <p className="text-sm opacity-60 font-mono tracking-widest mt-1">ระบบคำนวณ / จัดการสูตรวัตถุดิบ</p>
        </div>
        <div className="flex flex-wrap gap-2 md:gap-4 items-center justify-center lg:justify-end w-full lg:w-auto">
          {user ? (
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold opacity-60 uppercase hidden sm:inline-block">{user.email}</span>
              <button 
                onClick={logout}
                className="border border-[#141414] px-3 py-1.5 md:px-4 md:py-2 text-sm font-bold hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors uppercase tracking-widest flex items-center gap-2"
              >
                <LogOut size={14} /> <span className="hidden sm:inline">ออกจากระบบ</span>
              </button>
            </div>
          ) : (
            <button 
              onClick={loginWithGoogle}
              className="border border-[#141414] px-3 py-1.5 md:px-4 md:py-2 text-sm font-bold hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors uppercase tracking-widest flex items-center gap-2 bg-[#f0f0ee]"
            >
              <LogIn size={14} /> เข้าสู่ระบบ
            </button>
          )}

          <div className="bg-[#141414] text-[#E4E3E0] px-3 py-1.5 md:px-4 md:py-2 text-sm font-mono uppercase tracking-wider">
            {recipeName ? <span className="hidden sm:inline">สูตรอาหาร: {recipeName}</span> : 'ยังไม่ระบุสูตร'} {ingredients.length > 0 ? `(${ingredients.length})` : ''}
          </div>
          <button 
            onClick={clearTable}
            className="border border-[#141414] px-3 py-1.5 md:px-4 md:py-2 text-sm font-bold hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors uppercase tracking-widest"
          >
            ล้าง
          </button>
          <button 
            onClick={downloadCSV}
            disabled={ingredients.length === 0}
            className="border border-[#141414] px-3 py-1.5 md:px-4 md:py-2 text-sm font-bold bg-[#f0f0ee] text-[#141414] flex items-center gap-2 hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors uppercase tracking-widest disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <Download size={14} />
            <span className="hidden sm:inline">CSV</span>
          </button>
          <button 
            onClick={downloadPDF}
            disabled={ingredients.length === 0 || isGeneratingPDF}
            className="border border-[#141414] px-3 py-1.5 md:px-4 md:py-2 text-sm font-bold bg-[#141414] text-[#E4E3E0] flex items-center gap-2 hover:opacity-90 transition-colors uppercase tracking-widest disabled:opacity-30 disabled:cursor-not-allowed"
          >
            <FileText size={14} />
            <span className="hidden sm:inline">{isGeneratingPDF ? 'PDF...' : 'PDF'}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex flex-col md:flex-row overflow-hidden">
        {/* Input Sidebar */}
        <aside className="w-full md:w-80 border-b md:border-b-0 md:border-r border-[#141414] p-4 md:p-6 bg-[#dcdbd7] flex flex-col gap-6 shrink-0 overflow-y-auto">
          <div className="flex flex-col gap-6">
            <div className="space-y-2 border-b border-[#141414]/10 pb-6">
              <label className="high-density-label">เลือก/ตั้งชื่อสูตรอาหาร</label>
              <input
                type="text"
                list="recipe-names"
                value={recipeName}
                onChange={(e) => setRecipeName(e.target.value)}
                className="high-density-input font-bold text-lg"
                placeholder="ระบุชื่อสูตร..."
              />
              <datalist id="recipe-names">
                <option value="สูตรหมูเล็ก" />
                <option value="สูตรหมูขุน" />
                <option value="สูตรแม่หมู" />
                <option value="สูตรหมูรุ่น" />
              </datalist>
            </div>

            <div className="flex flex-col gap-2">
              <button 
                onClick={() => {
                  setNewCategory('วัตถุดิบหลัก');
                  setIsModalOpen(true);
                }}
                className="w-full bg-[#141414] text-[#E4E3E0] py-4 text-sm font-bold uppercase hover:opacity-90 active:scale-[0.98] transition-all tracking-[0.2em] flex items-center justify-center gap-3 border-2 border-[#141414]"
              >
                <div className="p-1 border border-[#E4E3E0]/30 rounded-full">
                  <Plus size={16} />
                </div>
                <span>เพิ่มวัตถุดิบ</span>
              </button>
            </div>

            <div className="flex flex-col gap-2">
              {activeRecipeId ? (
                <>
                  <button 
                    onClick={updateRecipe}
                    disabled={ingredients.length === 0}
                    className="w-full border border-[#141414] py-3 text-sm font-bold uppercase disabled:opacity-20 disabled:cursor-not-allowed tracking-widest bg-[#141414] text-[#E4E3E0] hover:opacity-90 transition-colors"
                  >
                    อัปเดตสูตรปัจจุบัน
                  </button>
                  <button 
                    onClick={saveRecipeAsNew}
                    disabled={ingredients.length === 0}
                    className="w-full border border-[#141414] py-3 text-sm font-bold uppercase hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors disabled:opacity-20 disabled:cursor-not-allowed tracking-widest"
                  >
                    บันทึกเป็นสูตรใหม่
                  </button>
                </>
              ) : (
                <button 
                  onClick={saveRecipeAsNew}
                  disabled={ingredients.length === 0}
                  className="w-full border border-[#141414] py-3 text-sm font-bold uppercase hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors disabled:opacity-20 disabled:cursor-not-allowed tracking-widest"
                >
                  บันทึกสูตรลงประวัติ
                </button>
              )}
              <button 
                onClick={() => setShowHistory(!showHistory)}
                className={`w-full py-3 text-sm font-bold uppercase transition-colors tracking-widest border border-transparent ${showHistory ? 'bg-[#141414] text-[#E4E3E0]' : 'hover:border-[#141414]'}`}
              >
                {showHistory ? 'กลับไปที่ตาราง' : `ดูประวัติ (${history.length})`}
              </button>
            </div>

            <div className="space-y-6 pt-6 border-t border-[#141414]/10">
              <h3 className="text-sm font-bold uppercase tracking-[0.1em] opacity-40">รายการที่แนะนำ</h3>
              
              <div className="flex flex-col gap-6">
                {(user && dbMaterials.length > 0) ? (
                  <div className="space-y-2">
                    <p className="text-sm font-bold text-[#141414]/60 uppercase tracking-widest border-l-2 border-[#141414] pl-2">My Saved Materials</p>
                    <div className="flex flex-wrap gap-1.5">
                      {dbMaterials.map(mat => (
                        <button
                          key={mat.id}
                          onClick={() => {
                            if (!ingredients.find(i => i.id === mat.id)) {
                              setIngredients([...ingredients, { ...mat, usageAmount: 1 }]);
                            }
                          }}
                          className="text-sm px-2 py-1 border border-[#141414]/20 rounded-none hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors font-bold tracking-tight bg-white/30 text-left"
                        >
                          {mat.name}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                {(Object.entries(savedCategories) as [string, string[]][]).map(([category, names]) => (
                  <div key={category} className="space-y-2">
                    <p className="text-sm font-bold text-[#141414]/60 uppercase tracking-widest border-l-2 border-[#141414] pl-2">{category}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {names.map(name => (
                        <button
                          key={name}
                          onClick={() => {
                            setNewName(name);
                            setNewCategory(category);
                            setIsModalOpen(true);
                          }}
                          className="text-sm px-2 py-1 border border-[#141414]/20 rounded-none hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors font-bold tracking-tight bg-white/30 text-left"
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-auto p-4 border border-dashed border-[#141414] opacity-40 bg-[#c9c8c4]">
            <p className="text-sm leading-relaxed uppercase font-medium">
              ข้อมูลปัจจุบัน<br/>
              น้ำหนักเฉลี่ย: {totals.costPerKg.toFixed(2)} ฿/กก.<br/>
              <span className="text-sm opacity-70">BREAKDOWN:</span><br/>
              {(Object.entries(totals.byCategory) as [string, number][]).map(([cat, cost]) => (
                <span key={cat} className="block text-sm tracking-tighter">
                  {cat}: {((cost/totals.cost)*100 || 0).toFixed(1)}%
                </span>
              ))}
            </p>
          </div>
        </aside>

        {/* Matrix Table Section or History Section */}
        <section className="flex-1 flex flex-col overflow-hidden bg-[#fbfbf9]">
          <div className="flex-1 overflow-auto">
            {showHistory ? (
              <div className="p-8">
                <h2 className="text-xl font-bold uppercase italic font-serif mb-8 border-b border-[#141414] pb-4">Recipe History Matrix</h2>
                <div className="grid grid-cols-1 gap-4">
                  {history.length === 0 ? (
                    <div className="py-20 text-center opacity-30 font-bold uppercase tracking-widest text-sm">No History Found</div>
                  ) : (
                    history.map(item => (
                      <div key={item.id} className="border border-[#141414] p-6 bg-white hover:shadow-[8px_8px_0_0_#141414] transition-all flex flex-col gap-4">
                        <div className="flex justify-between items-start">
                          <div>
                            <p className="text-sm font-mono opacity-50 uppercase">{item.date || (item.createdAt?.toDate ? item.createdAt.toDate().toLocaleString('th-TH') : '')}</p>
                            <h4 className="text-lg font-bold uppercase tracking-tighter">{item.name}</h4>
                          </div>
                          <div className="text-right flex flex-col items-end gap-2">
                            <div>
                              <p className="text-sm font-bold uppercase text-yellow-600">Cost per KG</p>
                              <p className="text-3xl font-bold font-mono">฿{item.costPerKg.toFixed(2)}</p>
                            </div>
                            <button 
                              onClick={() => {
                                setRecipeName(item.name);
                                setIngredients(item.ingredients || []);
                                setActiveRecipeId(item.id);
                                setShowHistory(false);
                              }}
                              className="text-sm bg-[#141414] text-[#E4E3E0] px-4 py-1.5 font-bold uppercase hover:opacity-80 transition-opacity"
                            >
                              เรียกดู/แก้ไขสูตรนี้
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-[#141414]/10 pt-4">
                          <div className="space-y-1">
                            <p className="text-sm font-bold uppercase opacity-40">Weight</p>
                            <p className="text-sm font-mono">{item.totalWeight.toFixed(2)} kg</p>
                          </div>
                          <div className="space-y-1">
                            <p className="text-sm font-bold uppercase opacity-40">Total Cost</p>
                            <p className="text-sm font-mono font-bold">฿{item.totalCost.toLocaleString()}</p>
                          </div>
                          <div className="space-y-1 col-span-1">
                            <p className="text-sm font-bold uppercase opacity-40">Breakdown</p>
                            <div className="flex flex-wrap gap-2">
                              {(Object.entries(item.categoryBreakdown) as [string, number][]).map(([cat, cost]) => (
                                <span key={cat} className="text-[7px] px-1 bg-slate-100 font-bold border border-slate-200 uppercase whitespace-nowrap">
                                  {cat}: {((cost/item.totalCost)*100).toFixed(0)}%
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (
              ingredients.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-[#141414] opacity-20 gap-4 uppercase tracking-[0.3em]">
                  <Calculator size={64} strokeWidth={1} />
                  <span className="text-sm font-bold italic serif">ตารางว่างเปล่า</span>
                </div>
              ) : (
                <div className="w-full">
                  <table className="w-full text-left border-collapse min-w-[900px]">
                    <thead className="bg-[#f0f0ee] sticky top-0 z-10 shadow-sm">
                    <tr className="border-b border-[#141414]">
                      <th className="high-density-table-head w-16">ลำดับ</th>
                      <th className="high-density-table-head">วัตถุดิบ (Ingredient)</th>
                      <th className="high-density-table-head text-right w-24">บรรจุ/หน่วย</th>
                      <th className="high-density-table-head text-right w-28">ราคา/หน่วย</th>
                      <th className="high-density-table-head text-right w-28">ปริมาณที่ใช้</th>
                      <th className="high-density-table-head text-right w-28">น้ำหนักรวม</th>
                      <th className="high-density-table-head text-right w-28">รวมเป็นเงิน</th>
                      <th className="high-density-table-head text-center w-12"></th>
                    </tr>
                  </thead>
                  <tbody className="text-base font-mono">
                    <AnimatePresence initial={false}>
                      {ingredients.map((item, idx) => (
                        <motion.tr 
                          key={item.id}
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, x: -20 }}
                          className="border-b border-[#141414]/10 hover:bg-[#141414] hover:text-[#E4E3E0] group transition-colors"
                        >
                          <td className="high-density-table-cell opacity-40 text-center font-bold">
                            {(idx + 1).toString().padStart(2, '0')}
                          </td>
                          <td className="high-density-table-cell font-sans font-bold uppercase tracking-tight">
                            <span className="text-sm bg-[#141414]/10 group-hover:bg-[#E4E3E0]/20 px-1 py-0.5 rounded-sm mr-2 font-mono">{item.category}</span>
                            {item.name}
                          </td>
                          <td className="high-density-table-cell text-right">
                            {item.weightPerBag.toFixed(2)} กก.
                          </td>
                          <td className="high-density-table-cell text-right font-bold w-32">
                            <div className="flex items-center justify-end gap-1">
                              <span>฿</span>
                              <input 
                                type="number" 
                                value={item.pricePerBag}
                                onChange={(e) => updateIngredientPrice(item.id, parseFloat(e.target.value) || 0)}
                                className="w-16 bg-transparent text-right border-b border-[#141414]/30 group-hover:border-[#E4E3E0]/50 focus:outline-none"
                              />
                            </div>
                          </td>
                          <td className="high-density-table-cell text-right text-blue-800 group-hover:text-[#93c5fd]">
                            <div className="flex items-center justify-end gap-2">
                              <button onClick={() => updateIngredientUsage(item.id, -1)} className="p-0.5 border border-[#141414]/20 group-hover:border-[#E4E3E0]/50 hover:bg-[#E4E3E0]/20 rounded-sm">
                                <Minus size={12} />
                              </button>
                              <span className="w-8 text-center">{item.usageAmount}</span>
                              <button onClick={() => updateIngredientUsage(item.id, 1)} className="p-0.5 border border-[#141414]/20 group-hover:border-[#E4E3E0]/50 hover:bg-[#E4E3E0]/20 rounded-sm">
                                <Plus size={12} />
                              </button>
                              <span className="text-sm ml-1">{item.usageUnit === 'kg' ? 'กก.' : 'ถุง'}</span>
                            </div>
                          </td>
                          <td className="high-density-table-cell text-right opacity-60">
                            {(item.usageUnit === 'kg' ? item.usageAmount : (item.weightPerBag * item.usageAmount)).toFixed(2)} กก.
                          </td>
                          <td className="high-density-table-cell text-right font-bold text-green-700 group-hover:text-[#86efac]">
                            ฿{(item.usageUnit === 'kg' ? (item.pricePerBag / (item.weightPerBag || 1)) * item.usageAmount : item.pricePerBag * item.usageAmount).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                          </td>
                          <td className="high-density-table-cell text-center p-0">
                            <button 
                              onClick={() => removeIngredient(item.id)}
                              className="p-4 text-[#141414]/20 group-hover:text-[#E4E3E0] hover:scale-125 transition-all"
                            >
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </motion.tr>
                      ))}
                    </AnimatePresence>
                  </tbody>
                  </table>
                </div>
              )
            )}
          </div>

          {/* Results Summary Section */}
          <div className="shrink-0 border-t border-[#141414] bg-[#141414] text-[#E4E3E0] p-6 lg:p-8 flex flex-col lg:flex-row justify-between items-center lg:items-end relative overflow-hidden gap-6">
            {/* Background Accent */}
            <div className="absolute top-0 right-0 w-64 h-full bg-[#1a1a1a] border-l border-[#141414] -skew-x-12 translate-x-12 hidden lg:block" />
            
            <div className="flex flex-wrap gap-6 lg:gap-12 relative z-10 w-full lg:w-auto mt-4 lg:mt-0 justify-center lg:justify-start">
              <div className="space-y-1 text-center lg:text-left">
                <p className="text-sm uppercase opacity-40 tracking-[0.2em] font-bold">น้ำหนักรวมทั้งหมด</p>
                <div className="flex items-baseline justify-center lg:justify-start gap-2">
                  <p className="text-3xl lg:text-4xl font-bold font-mono tracking-tighter">
                    {totals.weight.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                  <span className="text-sm font-bold uppercase opacity-30 tracking-widest">กก.</span>
                </div>
              </div>
              <div className="space-y-1 text-center lg:text-left">
                <p className="text-sm uppercase opacity-40 tracking-[0.2em] font-bold">ต้นทุนรวมทั้งหมด</p>
                <div className="flex items-baseline justify-center lg:justify-start gap-2">
                  <p className="text-3xl lg:text-4xl font-bold font-mono tracking-tighter">
                    {totals.cost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </p>
                  <span className="text-sm font-bold uppercase opacity-30 tracking-widest">฿</span>
                </div>
              </div>
            </div>

            <div className="text-center lg:text-right space-y-1 bg-[#1a1a1a] p-4 lg:p-6 border border-[#2a2a2a] relative z-10 shadow-2xl w-full lg:w-auto">
              <p className="text-sm uppercase font-bold text-yellow-400 tracking-[0.2em]">ต้นทุนเฉลี่ยต่อกิโลกรัม</p>
              <div className="flex items-baseline justify-center lg:justify-end gap-2 text-white">
                <p className="text-4xl lg:text-6xl font-bold font-mono tracking-tighter leading-none">
                  {totals.costPerKg.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
                <span className="text-sm font-bold opacity-40 tracking-widest uppercase italic font-serif">฿/กก.</span>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#141414] p-3 text-sm font-mono flex justify-between opacity-40 uppercase tracking-[0.2em] bg-[#f0f0ee]">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <div className="w-1.5 h-1.5 bg-green-500 rounded-full" />
            ระบบพร้อมใช้งาน: กำลังคำนวณ
          </span>
          <span className="opacity-30 border-l border-[#141414] pl-4">
            Security: Hardened
          </span>
        </div>
        <div className="flex gap-6">
          <span>{new Date().toLocaleDateString('th-TH')}</span>
          <span>Matrix v1.0.0</span>
        </div>
      </footer>

      {/* Modal Dialog */}
      <AnimatePresence>
        {isModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsModalOpen(false)}
              className="absolute inset-0 bg-[#E4E3E0]/80 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative w-full max-w-md bg-[#f0f0ee] border-[4px] border-[#141414] shadow-[16px_16px_0_0_#141414] p-8 flex flex-col gap-8"
            >
              <div className="flex justify-between items-start">
                <div>
                  <h2 className="text-xl font-bold uppercase italic font-serif">เพิ่มวัตถุดิบ</h2>
                  <p className="text-sm font-mono opacity-50 uppercase tracking-widest">ป้อนข้อมูลลงตาราง</p>
                </div>
                <button 
                  onClick={() => setIsModalOpen(false)}
                  className="p-2 border border-[#141414] hover:bg-[#141414] hover:text-[#E4E3E0] transition-colors"
                >
                  <Plus size={16} className="rotate-45" />
                </button>
              </div>

              <div className="space-y-6">
                <div className="space-y-4">
                  <div className="space-y-1">
                    <label className="high-density-label">หมวดหมู่</label>
                    <div className="flex flex-col gap-2">
                      <div className="flex flex-wrap gap-2">
                        {Object.keys(savedCategories).map(cat => (
                          <button
                            key={cat}
                            onClick={() => setNewCategory(cat)}
                            className={`text-sm px-3 py-1.5 border border-[#141414] font-bold uppercase transition-all ${newCategory === cat ? 'bg-[#141414] text-[#E4E3E0]' : 'bg-transparent text-[#141414] hover:bg-[#141414]/5'}`}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>
                      <input 
                        type="text" 
                        value={newCategory} 
                        onChange={(e) => setNewCategory(e.target.value)} 
                        placeholder="...หรือพิมพ์เพิ่มหมวดหมู่ใหม่"
                        className="high-density-input font-bold text-sm mt-2" 
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="high-density-label">ชื่อวัตถุดิบ</label>
                    <input 
                      type="text" 
                      placeholder="พิมพ์ชื่อหรือเลือกจากรายการ..."
                      className="high-density-input text-lg font-bold"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      list="ingredient-suggestions-modal"
                      autoFocus
                    />
                    <datalist id="ingredient-suggestions-modal">
                      {Object.values(savedCategories).flat().map(name => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-8">
                  <div className="flex flex-col justify-end space-y-1">
                    <label className="high-density-label">น้ำหนักต่อบรรจุภัณฑ์ (กก.)</label>
                    <input 
                      type="number" 
                      placeholder="30"
                      className="high-density-input font-mono text-lg"
                      value={newWeight}
                      onChange={(e) => setNewWeight(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col justify-end space-y-1">
                    <div className="flex justify-between items-end">
                      <label className="high-density-label">ปริมาณที่ใช้</label>
                      <div className="flex gap-1 pb-1">
                        <button 
                          onClick={() => setNewUsageUnit('bag')} 
                          className={`text-sm px-2 py-0.5 border border-[#141414] font-bold uppercase transition-all ${newUsageUnit === 'bag' ? 'bg-[#141414] text-[#E4E3E0]' : 'bg-transparent text-[#141414]'}`}
                        >
                          กระสอบ
                        </button>
                        <button 
                          onClick={() => setNewUsageUnit('kg')}
                          className={`text-sm px-2 py-0.5 border border-[#141414] font-bold uppercase transition-all ${newUsageUnit === 'kg' ? 'bg-[#141414] text-[#E4E3E0]' : 'bg-transparent text-[#141414]'}`}
                        >
                          กิโลกรัม
                        </button>
                      </div>
                    </div>
                    <input 
                      type="number" 
                      placeholder={newUsageUnit === 'bag' ? "10" : "0.5"}
                      className="high-density-input font-mono text-lg"
                      value={newUsageAmount}
                      onChange={(e) => setNewUsageAmount(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="high-density-label">ราคาต่อบรรจุภัณฑ์ (฿)</label>
                  <input 
                    type="number" 
                    placeholder="450"
                    className="high-density-input font-mono text-lg"
                    value={newPrice}
                    onChange={(e) => setNewPrice(e.target.value)}
                  />
                </div>

                <button 
                  onClick={addIngredient}
                  className="w-full bg-[#141414] text-[#E4E3E0] py-5 text-sm font-bold uppercase mt-4 hover:opacity-90 active:scale-[0.98] transition-all tracking-[0.3em] flex items-center justify-center gap-3"
                >
                  ยืนยันการเพิ่มรายการ
                  <ChevronRight size={18} />
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Hidden PDF Report Container */}
      <div style={{ position: 'absolute', top: '-9999px', left: '-9999px', width: '800px' }}>
        <div id="pdf-report-container" className="bg-[#ffffff] text-[#000000] p-12 font-sans hidden">
          {/* Header */}
          <div className="flex justify-between items-end border-b-4 border-[#000000] pb-6 mb-8 mt-4">
            <div>
              <h1 className="text-4xl font-extrabold tracking-tighter uppercase mb-2">นิพนธุ์ฟาร์ม</h1>
              <p className="text-sm font-bold text-[#6b7280] uppercase tracking-widest leading-relaxed">
                Feed Cost Matrix v1.0<br/>
                รายงานสรุปวิเคราะห์ต้นทุนอาหารสัตว์
              </p>
            </div>
            <div className="text-right text-sm">
              <p><span className="font-bold">Farm / Org:</span> __________________________</p>
              <p className="mt-1"><span className="font-bold">Recipe Name:</span> <span className="text-lg bg-[#e5e7eb] px-2 py-0.5 ml-1">{recipeName || 'ไม่ระบุ'}</span></p>
              <p className="mt-1"><span className="font-bold">Print Date:</span> {new Date().toLocaleString('th-TH')}</p>
            </div>
          </div>

          {/* Key Metrics */}
          <div className="grid grid-cols-3 gap-6 mb-10">
            <div className="bg-[#f3f4f6] p-6 border-l-4 border-[#000000]">
              <p className="text-sm font-bold text-[#6b7280] uppercase tracking-widest mb-1">Total Weight / น้ำหนักรวม</p>
              <p className="text-3xl font-extrabold">{totals.weight.toFixed(2)} <span className="text-base text-[#6b7280]">KG.</span></p>
            </div>
            <div className="bg-[#f3f4f6] p-6 border-l-4 border-[#000000]">
              <p className="text-sm font-bold text-[#6b7280] uppercase tracking-widest mb-1">Total Cost / ต้นทุนรวม</p>
              <p className="text-3xl font-extrabold">{totals.cost.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})} <span className="text-base text-[#6b7280]">฿</span></p>
            </div>
            <div className="bg-[#000000] text-[#ffffff] p-6">
              <p className="text-sm font-bold text-[#d1d5db] uppercase tracking-widest mb-1">Avg Cost / ต้นทุนเฉลี่ยต่อ กก.</p>
              <p className="text-3xl font-extrabold text-[#d2ff00]">{totals.costPerKg.toFixed(2)} <span className="text-base text-[#ffffff80]">฿/KG.</span></p>
            </div>
          </div>

          {/* Ingredients Table */}
          <h2 className="text-xl font-bold uppercase tracking-wider mb-4 border-b border-[#d1d5db] pb-2">Ingredients Details / รายละเอียดวัตถุดิบ</h2>
          <table className="w-full text-sm mb-12 border-collapse">
            <thead>
              <tr className="bg-[#111827] text-[#ffffff]">
                <th className="py-3 px-4 text-left font-bold w-12 border border-[#111827]">#</th>
                <th className="py-3 px-4 text-left font-bold border border-[#111827]">Item / รายการ</th>
                <th className="py-3 px-4 text-right font-bold w-20 border border-[#111827]">Category</th>
                <th className="py-3 px-4 text-right font-bold w-24 border border-[#111827]">Usage</th>
                <th className="py-3 px-4 text-right font-bold w-28 border border-[#111827]">Weight (KG)</th>
                <th className="py-3 px-4 text-right font-bold w-32 border border-[#111827]">Cost (฿)</th>
              </tr>
            </thead>
            <tbody>
              {ingredients.map((item, idx) => {
                const totalWeight = item.usageUnit === 'kg' ? item.usageAmount : (item.weightPerBag * item.usageAmount);
                const totalCost = item.usageUnit === 'kg' ? (item.pricePerBag / (item.weightPerBag || 1)) * item.usageAmount : item.pricePerBag * item.usageAmount;
                const isHighlight = item.category !== 'วัตถุดิบหลัก';
                
                return (
                  <tr key={item.id} className={idx % 2 === 0 ? "bg-[#ffffff]" : "bg-[#f9fafb]"}>
                    <td className="py-3 px-4 text-left border border-[#d1d5db] text-[#6b7280]">{idx + 1}</td>
                    <td className="py-3 px-4 text-left border border-[#d1d5db] font-bold">{item.name}</td>
                    <td className="py-3 px-4 text-right border border-[#d1d5db] text-sm">
                      <span className={isHighlight ? "bg-[#e5e7eb] px-2 py-1" : ""}>{item.category}</span>
                    </td>
                    <td className="py-3 px-4 text-right border border-[#d1d5db]">
                      {item.usageAmount} {item.usageUnit === 'kg' ? 'KG' : 'Bag'}
                    </td>
                    <td className="py-3 px-4 text-right border border-[#d1d5db] font-mono">
                      {totalWeight.toFixed(2)}
                    </td>
                    <td className="py-3 px-4 text-right border border-[#d1d5db] font-mono font-bold text-[#15803d]">
                      {totalCost.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                    </td>
                  </tr>
                );
              })}
              {ingredients.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#9ca3af] italic border border-[#d1d5db]">ไม่มีข้อมูลรายการ (No ingredients)</td>
                </tr>
              )}
            </tbody>
          </table>

          {/* Category Breakdown */}
          <div className="flex gap-12">
            <div className="flex-1">
              <h2 className="text-xl font-bold uppercase tracking-wider mb-4 border-b border-[#d1d5db] pb-2">Cost Breakdown / สัดส่วนหมวดหมู่</h2>
              <div className="space-y-3">
                {(Object.entries(totals.byCategory) as [string, number][]).map(([cat, cost]) => {
                  const pct = ((cost / totals.cost) * 100) || 0;
                  return (
                    <div key={cat} className="flex justify-between items-center text-sm border-b border-[#f3f4f6] pb-2">
                      <div className="flex items-center gap-2">
                        <div className={`w-3 h-3 rounded-full ${cat === 'วัตถุดิบหลัก' ? 'bg-[#000000]' : cat === 'วิตามิน/อาหารเสริม' ? 'bg-[#f97316]' : 'bg-[#ef4444]'}`}></div>
                        <span className="font-bold">{cat}</span>
                      </div>
                      <div className="flex items-center gap-4">
                        <span className="text-[#6b7280] font-mono w-24 text-right">{cost.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})} ฿</span>
                        <span className="bg-[#f3f4f6] px-2 py-1 font-mono font-bold w-16 text-right">{pct.toFixed(1)}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div className="w-64 pt-6 text-center text-sm text-[#9ca3af]">
              <div className="w-40 h-px bg-[#d1d5db] mx-auto mb-4 mt-8"></div>
              <p>ผู้คำนวณ / Approved By</p>
              <p className="mt-2">วันที่ ________/________/________</p>
            </div>
          </div>
          
          {/* Footer */}
          <div className="mt-16 text-center text-sm text-[#9ca3af] uppercase tracking-widest border-t border-[#e5e7eb] pt-4">
            Generated by Feed Cost Matrix System &copy; {new Date().getFullYear()}
          </div>
        </div>
      </div>
    </div>
  );
}
