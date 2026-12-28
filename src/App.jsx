import { useEffect, useState } from 'react';
import './App.css';
import { supabase } from './supabase';

const emptyMedicine = {
  generic_name: '',
  brand_names: '',
  formulation: '',
  strength: '',
  image_url: '',
  published: false, 
};
const emptyRule = {
  dose_category: '',
  medicine_id: '',
  indication: '',
  dose_value: '',
  dose_basis: 'mg/kg/dose',
  frequency_per_day: '',
  max_single_mg: '',
  max_daily_mg: '',
  concentration_mg_per_ml: '',
  duration: '',
  route: '',
  reference: '',
  review_status: 'needs_review',
};
const homeCardStyle = {
  background: '#f8fbff',
  border: '1px solid #dce8f2',
  borderRadius: '16px',
  padding: '22px',
  minHeight: '180px',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
  gap: '12px'
};
const styles = {
  app: {
    fontFamily: 'Arial, sans-serif',
    background: '#f3f6fa',
    minHeight: '100vh',
    color: '#183047',
  },
  header: {
    background: '#075985',
    color: 'white',
    padding: 22,
    textAlign: 'center',
  },
  main: {
    maxWidth: 850,
    margin: 'auto',
    padding: 18,
  },
  panel: {
    background: 'white',
    padding: 18,
    margin: '18px 0',
    borderRadius: 12,
    boxShadow: '0 2px 8px #00000010',
  },
  input: {
    width: '100%',
    padding: 11,
    margin: '7px 0 12px',
    border: '1px solid #ccd5df',
    borderRadius: 7,
    boxSizing: 'border-box',
  },
  button: {
    background: '#087e8b',
    color: 'white',
    border: 0,
    borderRadius: 7,
    padding: '10px 15px',
    margin: '5px',
    cursor: 'pointer',
  },
  item: {
    background: '#f1f5f9',
    padding: 13,
    borderRadius: 8,
    margin: '10px 0',
  },
  footer: {
    textAlign: 'center',
    padding: 20,
    color: '#64748b',
    fontSize: 13,
  },
};

function normalizeDoseCategory(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, '').replace(/-/g, '');
}

function isPediatricDoseRule(rule) {
  const category = normalizeDoseCategory(rule.dose_category);
  return ['pediatric', 'pediatrics', 'paediatric', 'paediatrics', 'pedi', 'child', 'children'].includes(category);
}

function calculatePediInjectableDose(medicineId, weight, rules, isAdmin) {
  const kg = Number(weight);
  if (!medicineId) return { error: 'Please select a medicine.' };
  if (weight === '' || !Number.isFinite(kg) || kg <= 0) {
    return { error: 'Please enter a valid weight in kg.' };
  }

  const supportedBases = ['mg/kg/day', 'mg/kg/dose', 'mL/kg/day', 'mL/kg/dose'];
  const matchingRules = (rules || []).filter((r) =>
    String(r.medicine_id) === String(medicineId) &&
    isPediatricDoseRule(r) &&
    (isAdmin || String(r.review_status || '').trim().toLowerCase() === 'verified') &&
    supportedBases.includes(String(r.dose_basis || '').toLowerCase().replace(/\s/g, '')) &&
    r.dose_value !== null && r.dose_value !== '' &&
    Number.isFinite(Number(r.dose_value)) && Number(r.dose_value) > 0
  );
  const rule = matchingRules[0];
  if (!rule) {
    const sameMedicine = (rules || []).filter((r) => String(r.medicine_id) === String(medicineId));
    if (!sameMedicine.length) return { error: 'This medicine has no Dose Rule linked to its Medicine ID. Re-verify the medicine record to create/link its weight-based rule.' };
    if (!sameMedicine.some(isPediatricDoseRule)) return { error: 'Dose Rule found, but its Dose Category is not Pediatric. Set Dose Category to Pediatric and Verify again.' };
    if (!sameMedicine.some((r) => String(r.review_status || '').trim().toLowerCase() === 'verified')) return { error: 'Pediatric Dose Rule found, but it is not Verified. Verify and Publish it first.' };
    return { error: 'Verified Pediatric rule found, but Dose Basis must be one of the four supported weight-based bases and Dose Value must be positive.' };
  }

  const dose = Number(rule.dose_value);
  const frequency = rule.frequency_per_day === null || rule.frequency_per_day === '' ? null : Number(rule.frequency_per_day);
  const basis = String(rule.dose_basis || '').toLowerCase().replace(/\s/g, '');
  const perDay = basis.endsWith('/day');
  if (!Number.isFinite(dose) || dose <= 0) return { error: 'Dose calculation data not available for this medicine yet.' };
  if (perDay && (!Number.isFinite(frequency) || frequency <= 0)) {
    return { error: 'Frequency per day is required for /day dose basis.' };
  }

  const concentration = Number(rule.concentration_mg_per_ml);
  let mg = null;
  let volume = null;
  if (basis === 'mg/kg/dose') mg = dose * kg;
  else if (basis === 'mg/kg/day') mg = (dose * kg) / frequency;
  else if (basis === 'mL/kg/dose') volume = dose * kg;
  else if (basis === 'mL/kg/day') volume = (dose * kg) / frequency;
  else return { error: 'Unsupported dose basis.' };

  if (mg !== null && Number.isFinite(concentration) && concentration > 0) volume = mg / concentration;
  if (mg === null && volume !== null && Number.isFinite(concentration) && concentration > 0) mg = volume * concentration;
  if (mg !== null && rule.max_single_mg != null && mg > Number(rule.max_single_mg)) return { error: 'Dose exceeds maximum single dose.' };
  if (mg !== null && rule.max_daily_mg != null && frequency != null && mg * frequency > Number(rule.max_daily_mg)) return { error: 'Dose exceeds maximum daily dose.' };
  return { mg, volume, amount: basis.startsWith('mL/') ? volume : mg, amountUnit: basis.startsWith('mL/') ? 'mL' : 'mg', rule };
}
function App() {
  const [medicines, setMedicines] = useState([]);
  const [activePage, setActivePage] = useState('home');
  const [pediCategory, setPediCategory] = useState('');
  const [pediMedicine, setPediMedicine] = useState('');
  const [pediWeight, setPediWeight] = useState('');
  const [pediResult, setPediResult] = useState(null);
  const [pediIndication, setPediIndication] = useState('');
  const pediCategories = [
    'Pedi Injectable',
    'Pedi Syrup',
    'Pedi IV Fluid',
    'Pedi Drops',
  ];
  const [rules, setRules] = useState([]);
  const [search, setSearch] = useState('');
  const [weight, setWeight] = useState('');
  const [selectedMedicine, setSelectedMedicine] = useState(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [user, setUser] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [message, setMessage] = useState('');

  const [medicineForm, setMedicineForm] = useState(emptyMedicine);
  const [ruleForm, setRuleForm] = useState(emptyRule);
  const [editingMedicine, setEditingMedicine] = useState(null);
  const [medicineImageFile, setMedicineImageFile] = useState(null);
  const [medicineImagePreview, setMedicineImagePreview] = useState('');
  const [editingRule, setEditingRule] = useState(null);
  const [importRows, setImportRows] = useState([]);
  const [pediatricProtocols, setPediatricProtocols] = useState([]);
  const [pediatricSearch, setPediatricSearch] = useState('');
  const [publicProtocols, setPublicProtocols] = useState([]);
  const [importMessage, setImportMessage] = useState('');
  const [importing, setImporting] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importPreview, setImportPreview] = useState([]);
  const [importErrors, setImportErrors] = useState([]);
  const handleImportFile = (event) => {
    const file = event.target.files[0];
    if (!file) return;

    setImportFile(file);
    setImportMessage('');
    setImportPreview([]);
    setImportErrors([]);
  };
  const previewImport = async () => {
    if (!importFile) {
      setImportMessage('Please select a file first.');
      return;
    }

    try {
      setImporting(true);
      setImportMessage('');
      setImportErrors([]);
      setImportPreview([]);

      const text = await importFile.text();
      const data = JSON.parse(text);

      if (
        !Array.isArray(data.medicines) ||
        !Array.isArray(data.dose_rules) ||
        !data.protocols
      ) {
        throw new Error('Invalid JSON format.');
      }

      setImportRows(data);

      setImportPreview([
        { category: 'Medicines', count: data.medicines.length },
        { category: 'Dose Rules', count: data.dose_rules.length },
        {
          category: 'Injectable',
          count: (data.protocols.injectable || []).length,
        },
        { category: 'Syrup', count: (data.protocols.syrup || []).length },
        { category: 'Drops', count: (data.protocols.drops || []).length },
        {
          category: 'Nebulization',
          count: (data.protocols.nebulization || []).length,
        },
        { category: 'Fluid', count: (data.protocols.fluid || []).length },
        {
          category: 'Anticonvulsant',
          count: (data.protocols.anticonvulsant || []).length,
        },
      ]);

      setImportMessage('JSON file read successfully!');
    } catch (error) {
      setImportErrors([error.message]);
      setImportMessage('Could not read JSON file.');
    } finally {
      setImporting(false);
    }
  };

const importPediatricData = async () => {
  if (!importRows.medicines || !importRows.protocols) {
    setImportMessage('Please preview the JSON file first.');
    return;
  }

  try {
    setImporting(true);
    setImportMessage('');

    const normalize = (value) =>
      String(value || '').trim().toLowerCase();

    // 1. Load existing medicines
    const { data: existingMedicines, error: loadError } = await supabase
      .from('medicines')
      .select('id, generic_name, formulation');

    if (loadError) throw loadError;

    const medicineMap = new Map(
      (existingMedicines || []).map((medicine) => [
        normalize(medicine.generic_name) + '|' + normalize(medicine.formulation),
        medicine.id,
      ])
    );

    // 2. Prepare new medicines
    const newMedicines = (importRows.medicines || [])
      .filter((item) => item.generic_name)
      .filter((item) => {
        const key =
          normalize(item.generic_name) + '|' + normalize(item.formulation);
        return !medicineMap.has(key);
      })
      .map((item) => ({
        generic_name: item.generic_name,
        brand_names: Array.isArray(item.brand_names)
          ? item.brand_names
          : String(item.brand_names || '')
              .split(',')
              .map((brand) => brand.trim())
              .filter(Boolean),
        formulation: item.formulation || '',
        strength: item.strength || '',
        published: false,
      }));

    if (newMedicines.length > 0) {
      const { error } = await supabase
        .from('medicines')
        .insert(newMedicines);

      if (error) throw error;
    }

    // 3. Reload medicines to get their database IDs
    const { data: allMedicines, error: reloadError } = await supabase
      .from('medicines')
      .select('id, generic_name, formulation');

    if (reloadError) throw reloadError;

    allMedicines.forEach((medicine) => {
      const key =
        normalize(medicine.generic_name) + '|' + normalize(medicine.formulation);
      medicineMap.set(key, medicine.id);
    });

    // 4. Prepare dose rules for review
    const doseRows = (importRows.dose_rules || [])
      .map((item) => {
        const genericName =
          item.generic_name || item.medicine_name || item.medicine;

        const medicine = allMedicines.find(
          (entry) => normalize(entry.generic_name) === normalize(genericName)
        );

        const dose = Number(item.dose_value);
        const frequency = Number(item.frequency_per_day);

        if (!medicine || !Number.isFinite(dose) || dose <= 0 ||
            !Number.isFinite(frequency) || frequency <= 0) {
          return null;
        }

        return {
          dose_category: item.dose_category || 'pediatric',
          medicine_id: medicine.id,
          indication: item.indication || '',
          age_min_days: null,
          age_max_days: null,
          dose_value: dose,
          dose_basis: item.dose_basis || 'mg/kg/dose',
          frequency_per_day: frequency,
          max_single_mg: item.max_single_mg || null,
          max_daily_mg: item.max_daily_mg || null,
          concentration_mg_per_ml: item.concentration_mg_per_ml || null,
          duration: item.duration || '',
          route: item.route || '',
          reference: '',
          review_status: 'needs_review',
        };
      })
      .filter(Boolean);

    if (doseRows.length > 0) {
      const { error } = await supabase
        .from('dose_rules')
        .insert(doseRows);

      if (error) throw error;
    }

    // 5. Import pediatric protocols
    const categories = [
      'injectable',
      'syrup',
      'drops',
      'nebulization',
      'fluid',
      'anticonvulsant',
    ];

    const protocolRows = categories.flatMap((category) =>
      (importRows.protocols[category] || []).map((item) => ({
        category,
        dose_category: item.dose_category || 'pediatric',
        medicine_form: item.medicine_form || category,
        name: item.name || item.medicine || item.drug || item.title || null,
        strength: item.strength || null,
        dose_text: item.dose || item.dose_text || null,
        frequency: item.frequency || null,
        route: item.route || null,
        source_page: item.source_page || null,
        details: item,
        source_name:
          importRows.source?.filename || 'Pediatric Dose Guide',
        published: false,
        review_status: 'pending',
      }))
    );

    if (protocolRows.length > 0) {
      const { error } = await supabase
        .from('pediatric_protocols')
        .insert(protocolRows);

      if (error) throw error;
    }

    setImportMessage(
      `Import successful! New medicines: ${newMedicines.length}, Dose Rules: ${doseRows.length}, Protocols: ${protocolRows.length}.`
    );

    await loadAdminData();
  } catch (error) {
    setImportMessage('Import failed: ' + error.message);
  } finally {
    setImporting(false);
  }
};
  useEffect(() => {
    loadPublicData();
    checkUser();
  }, []);

  async function loadPublicData() {
    const { data: meds, error: medError } = await supabase
      .from('medicines')
      .select('*')
      .eq('published', true)
      .order('generic_name');

    const { data: doseRules, error: ruleError } = await supabase
      .from('dose_rules')
      .select('*')
      .eq('review_status', 'verified');
    const { data: protocols, error: protocolError } = await supabase
      .from('pediatric_protocols')
      .select('*')
      .eq('published', true)
      .eq('review_status', 'verified');
    if (medError || ruleError || protocolError) {
      setMessage('Could not load public medicine data.');
      return;
    }

    setMedicines(meds || []);
    setRules(doseRules || []);
    setPublicProtocols(protocols || []);
  }

  async function loadAdminData() {
    const { data: meds, error: medError } = await supabase
      .from('medicines')
      .select('*')
      .order('generic_name');

    const { data: doseRules, error: ruleError } = await supabase
      .from('dose_rules')
      .select('*')
      .order('created_at', { ascending: false });
    const { data: protocols, error: protocolError } = await supabase
      .from('pediatric_protocols')
      .select('*')
      .order('created_at', { ascending: false });

    if (medError || ruleError || protocolError) {
      setMessage('Admin data loading failed. Check permissions.');
      return;
    }

    setMedicines(meds || []);
    setRules(doseRules || []);
    setPediatricProtocols(protocols || []);
  }

  async function checkUser() {
    const { data } = await supabase.auth.getSession();
    const currentUser = data.session?.user;

    if (!currentUser) {
      setUser(null);
      setIsAdmin(false);
      return;
    }

    setUser(currentUser);

    const { data: admin, error } = await supabase
      .from('admin_users')
      .select('user_id')
      .eq('user_id', currentUser.id)
      .maybeSingle();

    const allowed = !error && Boolean(admin);
    setIsAdmin(allowed);

    if (allowed) {
      await loadAdminData();
    }
  }

  async function login(e) {
    e.preventDefault();
    setMessage('Logging in...');

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setMessage(error.message);
      return;
    }

    await checkUser();
    setMessage('Login successful.');
  }

  async function logout() {
    await supabase.auth.signOut();
    setUser(null);
    setIsAdmin(false);
    setSelectedMedicine(null);
    setMessage('Logged out.');
    await loadPublicData();
  }

  async function refreshData() {
    if (isAdmin) {
      await loadAdminData();
    } else {
      await loadPublicData();
    }
  }

  async function saveMedicine(e) {
    e.preventDefault();

    if (!isAdmin) return;

    try {
      let imageUrl = medicineForm.image_url || '';

      if (medicineImageFile) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(medicineImageFile.type)) {
          setMessage('Please upload a JPG, PNG or WebP image.');
          return;
        }
        if (medicineImageFile.size > 5 * 1024 * 1024) {
          setMessage('Image size must be 5 MB or less.');
          return;
        }

        const extension = medicineImageFile.name.split('.').pop().toLowerCase();
        const safeName = `${Date.now()}-${Math.random().toString(36).slice(2)}.${extension}`;
        const { error: uploadError } = await supabase.storage
          .from('medicine-images')
          .upload(safeName, medicineImageFile, {
            cacheControl: '3600',
            upsert: false,
            contentType: medicineImageFile.type,
          });
        if (uploadError) throw uploadError;

        const { data: publicUrlData } = supabase.storage
          .from('medicine-images')
          .getPublicUrl(safeName);
        imageUrl = publicUrlData.publicUrl;
      }

      const payload = {
        generic_name: medicineForm.generic_name.trim(),
        brand_names: medicineForm.brand_names
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
        formulation: medicineForm.formulation.trim(),
        strength: medicineForm.strength.trim(),
        image_url: imageUrl,
        published: false,
      };

      const result = editingMedicine
        ? await supabase
            .from('medicines')
            .update(payload)
            .eq('id', editingMedicine)
        : await supabase.from('medicines').insert(payload);

      if (result.error) throw result.error;

      setMedicineForm(emptyMedicine);
      setEditingMedicine(null);
      setMedicineImageFile(null);
      setMedicineImagePreview('');
      setMessage('Medicine saved successfully.');
      await loadAdminData();
    } catch (error) {
      setMessage('Could not save medicine: ' + error.message);
    }
  }

  async function saveRule(e) {
    e.preventDefault();

    if (!isAdmin) return;

    const optionalNumber = (value) => (value === '' ? null : Number(value));

    const payload = {
      dose_category: ruleForm.dose_category,
      medicine_id: ruleForm.medicine_id,
      indication: ruleForm.indication.trim(),
      age_min_days: null,
      age_max_days: null,
      dose_value: Number(ruleForm.dose_value),
      dose_basis: ruleForm.dose_basis,
      frequency_per_day: optionalNumber(ruleForm.frequency_per_day),
      max_single_mg: optionalNumber(ruleForm.max_single_mg),
      max_daily_mg: optionalNumber(ruleForm.max_daily_mg),
      concentration_mg_per_ml: optionalNumber(ruleForm.concentration_mg_per_ml),
      duration: ruleForm.duration.trim(),
      route: ruleForm.route.trim(),
      reference: ruleForm.reference.trim(),
      review_status: 'needs_review',
    };
    if (
      !payload.medicine_id ||
      !payload.dose_category ||
      !Number.isFinite(payload.dose_value) ||
      payload.dose_value <= 0 ||
      (['mg/kg/day', 'mL/kg/day'].includes(String(payload.dose_basis).toLowerCase()) &&
        (!Number.isFinite(payload.frequency_per_day) || payload.frequency_per_day <= 0))
    ) {
      setMessage('Please check the required dose rule fields.');
      return;
    }

    const result = editingRule
      ? await supabase.from('dose_rules').update(payload).eq('id', editingRule)
      : await supabase.from('dose_rules').insert(payload);

    if (result.error) {
      setMessage(result.error.message);
      return;
    }

    setRuleForm(emptyRule);
    setEditingRule(null);
    setMessage('Dose rule saved successfully.');
    await loadAdminData();
  }
  async function verifyDoseRule(id) {
    if (!isAdmin) return;

    const { error } = await supabase
      .from('dose_rules')
      .update({ review_status: 'verified' })
      .eq('id', id);

    if (error) {
      setMessage(error.message);
      return;
    }

    setMessage('Dose rule verified successfully.');
    await loadAdminData();
  }
  async function deleteMedicine(id) {
    if (!isAdmin) return;

    if (!window.confirm('Delete this medicine?')) return;

    const { error } = await supabase.from('medicines').delete().eq('id', id);

    if (error) {
      setMessage(error.message);
      return;
    }

    setMessage('Medicine deleted.');
    await loadAdminData();
  }

  async function deleteRule(id) {
    if (!isAdmin) return;

    if (!window.confirm('Delete this dose rule?')) return;

    const { error } = await supabase.from('dose_rules').delete().eq('id', id);

    if (error) {
      setMessage(error.message);
      return;
    }

    setMessage('Dose rule deleted.');
    await loadAdminData();
  }
  async function updatePediatricProtocol(id, updates) {
    if (!isAdmin) return;

    const { error } = await supabase
      .from('pediatric_protocols')
      .update(updates)
      .eq('id', id);

    if (error) {
      setMessage(error.message);
      return;
    }

    setMessage('Pediatric record updated successfully.');
    await loadAdminData();
  }
  async function deletePediatricProtocol(item) {
    if (!isAdmin) return;
    if (!window.confirm('Delete this record and its linked calculator dose rule?')) return;

    try {
      const calculator = item.details?.calculator || {};
      if (calculator.dose_rule_id) {
        const { error } = await supabase.from('dose_rules')
          .delete().eq('id', calculator.dose_rule_id);
        if (error) throw error;
      }

      if (calculator.medicine_id && calculator.created_medicine) {
        const { data: remainingRules, error: checkError } = await supabase
          .from('dose_rules').select('id').eq('medicine_id', calculator.medicine_id);
        if (checkError) throw checkError;
        if (!remainingRules || remainingRules.length === 0) {
          const { error } = await supabase.from('medicines')
            .delete().eq('id', calculator.medicine_id);
          if (error) throw error;
        }
      }

      const { error } = await supabase.from('pediatric_protocols')
        .delete().eq('id', item.id);
      if (error) throw error;

      setMessage('Record and linked calculator rule deleted.');
      await loadAdminData();
    } catch (error) {
      setMessage('Delete failed: ' + error.message);
    }
  }
  

  async function editPediatricProtocol(item) {
    const current = item.details?.calculator || {};
    const ask = (label, value = '') => prompt(label, value ?? '');

    const name = ask('Generic Name (required):', item.name || '');
    if (name === null) return;
    const category = ask('Category (required, e.g. injectable/syrup/drops):', item.category || '');
    if (category === null) return;
    const medicineForm = ask('Medicine Form (required):', item.medicine_form || '');
    if (medicineForm === null) return;
    const strength = ask('Strength (required):', item.strength || '');
    if (strength === null) return;

    const brandNames = ask('Brand Name (optional):', item.brand_names || '');
    if (brandNames === null) return;
    const searchTerms = ask('Alternative Names (optional):', item.search_terms || '');
    if (searchTerms === null) return;
    const route = ask('Route (optional):', item.route || current.route || '');
    if (route === null) return;
    const dose = ask('Dose Description (optional):', item.dose_text || '');
    if (dose === null) return;
    const doseValue = ask('Numeric Dose Value (optional, for calculation):', current.dose_value ?? '');
    if (doseValue === null) return;
    const doseBasis = ask('Dose Basis (mg/kg/day, mg/kg/dose, mL/kg/day, mL/kg/dose):', current.dose_basis || 'mg/kg/dose');
    if (doseBasis === null) return;
    const frequency = ask('Frequency per day (optional, e.g. OD=1, BD=2, TDS=3):', current.frequency_per_day ?? '');
    if (frequency === null) return;
    const concentration = ask('Concentration mg/mL (optional):', current.concentration_mg_per_ml ?? '');
    if (concentration === null) return;
    const frequencyText = ask('Frequency display (optional, e.g. BD, TDS):', item.frequency || '');
    if (frequencyText === null) return;
    const indication = ask('Indication (optional):', current.indication || '');
    if (indication === null) return;
    const duration = ask('Duration (optional):', current.duration || '');
    if (duration === null) return;

    if (!name.trim() || !category.trim() || !medicineForm.trim() || !strength.trim()) {
      alert('Generic Name, Category, Medicine Form and Strength are required.');
      return;
    }

    const numericOrNull = (value) => String(value ?? '').trim() === '' ? null : Number(value);
    const calculator = {
      ...current,
      dose_value: numericOrNull(doseValue),
      dose_basis: doseBasis.trim().toLowerCase() || 'mg/kg/dose',
      frequency_per_day: numericOrNull(frequency),
      age_min_days: null,
      age_max_days: null,
      max_single_mg: null,
      max_daily_mg: null,
      concentration_mg_per_ml: numericOrNull(concentration),
      route: route.trim(),
      indication: indication.trim(),
      duration: duration.trim(),
    };
    const validBases = ['mg/kg/day', 'mg/kg/dose', 'mL/kg/day', 'mL/kg/dose'];
    const hasDose = calculator.dose_value !== null;
    if (hasDose && (!Number.isFinite(calculator.dose_value) || calculator.dose_value <= 0 || !validBases.includes(calculator.dose_basis))) {
      alert('If Numeric Dose Value is entered, enter a valid positive dose and valid Dose Basis.');
      return;
    }
    if (hasDose && ['mg/kg/day', 'mL/kg/day'].includes(calculator.dose_basis) &&
        (!Number.isFinite(calculator.frequency_per_day) || calculator.frequency_per_day <= 0)) {
      alert('Frequency per day is required only for mg/kg/day or mL/kg/day dose basis.');
      return;
    }
    if (calculator.frequency_per_day !== null &&
        (!Number.isFinite(calculator.frequency_per_day) || calculator.frequency_per_day <= 0)) {
      alert('Frequency must be a positive number, or left blank.');
      return;
    }
    if (calculator.concentration_mg_per_ml !== null &&
        (!Number.isFinite(calculator.concentration_mg_per_ml) || calculator.concentration_mg_per_ml <= 0)) {
      alert('Concentration must be a positive number, or left blank.');
      return;
    }

    try {
      if (current.dose_rule_id) {
        const { error } = await supabase.from('dose_rules')
          .update({ review_status: 'needs_review' }).eq('id', current.dose_rule_id);
        if (error) throw error;
      }
      if (current.medicine_id) {
        const { error } = await supabase.from('medicines')
          .update({ published: false }).eq('id', current.medicine_id);
        if (error) throw error;
      }
      const { error } = await supabase.from('pediatric_protocols').update({
        name: name.trim(),
        category: category.trim().toLowerCase(),
        dose_category: (item.dose_category || 'pediatric').trim().toLowerCase(),
        medicine_form: medicineForm.trim().toLowerCase(),
        strength: strength.trim(),
        brand_names: brandNames.trim(),
        search_terms: searchTerms.trim(),
        dose_text: dose.trim(),
        frequency: frequencyText.trim(),
        route: route.trim(),
        details: {
          ...(item.details && typeof item.details === 'object' ? item.details : {}),
          calculator,
        },
        review_status: 'pending',
        published: false,
      }).eq('id', item.id);
      if (error) throw error;
      setMessage('Edited and saved. Optional fields can remain blank. Verify, then Publish.');
      await loadAdminData();
    } catch (error) {
      setMessage('Could not save edit: ' + error.message);
    }
  }

  async function verifyPediatricProtocol(item) {
    if (!isAdmin) return;
    const calculator = item.details?.calculator || {};
    if (!item.name?.trim() || !item.category?.trim() || !item.medicine_form?.trim() || !item.strength?.trim()) {
      alert('Please Edit this record and fill Generic Name, Category, Medicine Form and Strength.');
      return;
    }

    const hasDose = calculator.dose_value !== null && calculator.dose_value !== undefined && String(calculator.dose_value).trim() !== '';
    const validBases = ['mg/kg/day', 'mg/kg/dose', 'mL/kg/day', 'mL/kg/dose'];
    if (hasDose) {
      const dose = Number(calculator.dose_value);
      if (!Number.isFinite(dose) || dose <= 0 || !validBases.includes(calculator.dose_basis)) {
        alert('Numeric Dose Value or Dose Basis is invalid. Leave Numeric Dose Value blank if no calculator dose is available.');
        return;
      }
      if (['mg/kg/day', 'mL/kg/day'].includes(calculator.dose_basis) &&
          (!Number.isFinite(Number(calculator.frequency_per_day)) || Number(calculator.frequency_per_day) <= 0)) {
        alert('Frequency per day is required for mg/kg/day or mL/kg/day.');
        return;
      }
    }

    try {
      const formulation = item.medicine_form.trim();
      let medicineRecord = null;
      if (calculator.medicine_id) {
        const { data, error } = await supabase.from('medicines')
          .select('*').eq('id', calculator.medicine_id).maybeSingle();
        if (error) throw error;
        medicineRecord = data;
      }
      if (!medicineRecord) {
        const { data, error } = await supabase.from('medicines').select('*')
          .eq('generic_name', item.name.trim()).eq('formulation', formulation).maybeSingle();
        if (error) throw error;
        medicineRecord = data;
      }

      const medicinePayload = {
        generic_name: item.name.trim(),
        brand_names: String(item.brand_names || '').split(',').map((x) => x.trim()).filter(Boolean),
        formulation,
        strength: item.strength.trim(),
        published: false,
      };
      let medicineId = medicineRecord?.id;
      let createdMedicine = calculator.created_medicine || false;
      if (medicineId) {
        const { error } = await supabase.from('medicines').update(medicinePayload).eq('id', medicineId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from('medicines').insert([medicinePayload]).select().single();
        if (error) throw error;
        medicineId = data.id;
        createdMedicine = true;
      }

      let ruleId = null;
      if (hasDose) {
        const rulePayload = {
          dose_category: item.dose_category || 'pediatric',
          medicine_id: medicineId,
          indication: calculator.indication || '',
          age_min_days: null,
          age_max_days: null,
          dose_value: Number(calculator.dose_value),
          dose_basis: calculator.dose_basis,
          frequency_per_day: calculator.frequency_per_day === null || calculator.frequency_per_day === undefined || calculator.frequency_per_day === '' ? null : Number(calculator.frequency_per_day),
          max_single_mg: null,
          max_daily_mg: null,
          concentration_mg_per_ml: calculator.concentration_mg_per_ml ?? null,
          duration: calculator.duration || '',
          route: calculator.route || '',
          review_status: 'verified',
        };
        ruleId = calculator.dose_rule_id || null;
        if (ruleId) {
          const { error } = await supabase.from('dose_rules').update(rulePayload).eq('id', ruleId);
          if (error) throw error;
        } else {
          const { data, error } = await supabase.from('dose_rules').insert([rulePayload]).select().single();
          if (error) throw error;
          ruleId = data.id;
        }
      } else if (calculator.dose_rule_id) {
        const { error } = await supabase.from('dose_rules')
          .update({ review_status: 'needs_review' }).eq('id', calculator.dose_rule_id);
        if (error) throw error;
      }

      const updatedDetails = {
        ...(item.details && typeof item.details === 'object' ? item.details : {}),
        calculator: { ...calculator, medicine_id: medicineId, dose_rule_id: ruleId, created_medicine: createdMedicine },
      };
      const { error: protocolError } = await supabase.from('pediatric_protocols')
        .update({ details: updatedDetails, review_status: 'verified', published: false }).eq('id', item.id);
      if (protocolError) throw protocolError;

      setMessage(hasDose
        ? 'Verified. Publish to make this medicine and its dose rule available.'
        : 'Verified. No calculator dose entered, but the medicine can still be published as a reference record.');
      await loadAdminData();
    } catch (error) {
      setMessage('Verification failed: ' + error.message);
    }
  }

  async function publishPediatricProtocol(item) {
    if (!isAdmin) return;
    const calculator = item.details?.calculator || {};
    if (item.review_status !== 'verified' || !calculator.medicine_id) {
      alert('Verify this record first.');
      return;
    }
    try {
      if (calculator.dose_rule_id) {
        const { data: rule, error: ruleError } = await supabase.from('dose_rules')
          .select('review_status').eq('id', calculator.dose_rule_id).maybeSingle();
        if (ruleError) throw ruleError;
        if (!rule || rule.review_status !== 'verified') {
          throw new Error('Linked dose rule is not verified. Please Verify this record again.');
        }
      }
      const { error: medicineError } = await supabase.from('medicines')
        .update({ published: true }).eq('id', calculator.medicine_id);
      if (medicineError) throw medicineError;
      const { error: protocolError } = await supabase.from('pediatric_protocols')
        .update({ published: true }).eq('id', item.id);
      if (protocolError) throw protocolError;
      setMessage(calculator.dose_rule_id
        ? 'Published. Medicine and dose calculation are now available.'
        : 'Published. Medicine is available as a reference; dose calculation is not available until dose details are added.');
      await loadAdminData();
    } catch (error) {
      setMessage('Publish failed: ' + error.message);
    }
  }

  async function rejectPediatricProtocol(item) {
    if (!isAdmin) return;
    if (!window.confirm('Reject this drug record? It will not appear in the calculator.')) return;
    try {
      const calculator = item.details?.calculator || {};
      if (calculator.dose_rule_id) {
        const { error } = await supabase.from('dose_rules')
          .update({ review_status: 'needs_review' }).eq('id', calculator.dose_rule_id);
        if (error) throw error;
      }
      if (calculator.medicine_id) {
        const { data: otherVerified, error: checkError } = await supabase
          .from('dose_rules').select('id')
          .eq('medicine_id', calculator.medicine_id).eq('review_status', 'verified');
        if (checkError) throw checkError;
        if (!otherVerified || otherVerified.length === 0) {
          const { error } = await supabase.from('medicines')
            .update({ published: false }).eq('id', calculator.medicine_id);
          if (error) throw error;
        }
      }
      const { error } = await supabase.from('pediatric_protocols')
        .update({ review_status: 'rejected', published: false }).eq('id', item.id);
      if (error) throw error;
      setMessage('Record moved to Rejected status.');
      await loadAdminData();
    } catch (error) {
      setMessage('Reject failed: ' + error.message);
    }
  }

  function editMedicine(m) {
    setEditingMedicine(m.id);
    setMedicineForm({
      generic_name: m.generic_name || '',
      brand_names: Array.isArray(m.brand_names) ? m.brand_names.join(', ') : '',
      formulation: m.formulation || '',
      strength: m.strength || '',
      image_url: m.image_url || '',
      published: Boolean(m.published),
    });
    setMedicineImageFile(null);
    setMedicineImagePreview(m.image_url || '');
  }

  function editRule(r) {
    setEditingRule(r.id);
    setRuleForm({
      dose_category: r.dose_category || '',
      medicine_id: r.medicine_id || '',
      indication: r.indication || '',
      dose_value: r.dose_value ?? '',
      dose_basis: r.dose_basis || 'mg/kg/dose',
      frequency_per_day: r.frequency_per_day ?? '',
      max_single_mg: r.max_single_mg ?? '',
      max_daily_mg: r.max_daily_mg ?? '',
      concentration_mg_per_ml: r.concentration_mg_per_ml ?? '',
      duration: r.duration || '',
      route: r.route || '',
      reference: r.reference || '',
      review_status: r.review_status || 'needs_review',
    });
  }

  function calculateDose(rule) {
    const kg = Number(weight);
    if (!weight || !Number.isFinite(kg) || kg <= 0) return { error: 'Enter a valid weight in kg.' };
    const dose = rule.dose_value === null || rule.dose_value === '' ? NaN : Number(rule.dose_value);
    const frequency = rule.frequency_per_day === null || rule.frequency_per_day === '' ? null : Number(rule.frequency_per_day);
    const basis = (rule.dose_basis || '').toLowerCase().replace(/\s/g, '');
    const supportedBases = ['mg/kg/day', 'mg/kg/dose', 'mL/kg/day', 'mL/kg/dose'];
    if (!Number.isFinite(dose) || dose <= 0 || !supportedBases.includes(basis)) return { error: 'Dose calculation data not available for this medicine yet.' };
    if (basis.endsWith('/day') && (!Number.isFinite(frequency) || frequency <= 0)) {
      return { error: 'Frequency data is required for this dose basis.' };
    }
    let mg = null;
    let volume = null;
    if (basis === 'mg/kg/dose') mg = dose * kg;
    else if (basis === 'mg/kg/day') mg = (dose * kg) / frequency;
    else if (basis === 'mL/kg/dose') volume = dose * kg;
    else if (basis === 'mL/kg/day') volume = (dose * kg) / frequency;
    const concentration = Number(rule.concentration_mg_per_ml);
    if (mg !== null && Number.isFinite(concentration) && concentration > 0) volume = mg / concentration;
    if (mg === null && volume !== null && Number.isFinite(concentration) && concentration > 0) mg = volume * concentration;
    if (mg !== null && rule.max_single_mg != null && mg > Number(rule.max_single_mg)) return { error: 'Calculated dose exceeds maximum single dose. Do not use this result.' };
    if (mg !== null && rule.max_daily_mg != null && frequency != null && mg * frequency > Number(rule.max_daily_mg)) return { error: 'Calculated dose exceeds maximum daily dose. Do not use this result.' };
    return { mg, volume, amount: basis.startsWith('mL/') ? volume : mg, amountUnit: basis.startsWith('mL/') ? 'mL' : 'mg' };
  }

  const filteredMedicines = medicines.filter((m) => {
    const brands = Array.isArray(m.brand_names) ? m.brand_names.join(' ') : '';

    return `${m.generic_name} ${brands}`
      .toLowerCase()
      .includes(search.toLowerCase());
  });
  const pediatricMedicines = medicines.filter((item) =>
    publicProtocols.some((protocol) =>
      String(protocol.details?.calculator?.medicine_id || '') === String(item.id)
    ) || rules.some((rule) =>
      String(rule.medicine_id) === String(item.id) &&
      isPediatricDoseRule(rule) &&
      String(rule.review_status || '').trim().toLowerCase() === 'verified'
    )
  );
  const pediCategoryMedicines = pediatricMedicines.filter((item) => {
    const form = (item.formulation || '').toLowerCase();
    if (pediCategory === 'Pedi Injectable') return form.includes('inject');
    if (pediCategory === 'Pedi Syrup') return form.includes('syrup');
    if (pediCategory === 'Pedi Drops') return form.includes('drop');
    return false;
  });
  const selectedRules = selectedMedicine
    ? rules.filter((r) => String(r.medicine_id) === String(selectedMedicine.id))
    : [];

  return (
    <div style={styles.app}>
     <header style={{
  ...styles.header,
  background: '#ffffff',
  color: '#183047',
  padding: '12px 20px',
  display: 'flex',
  justifyContent: 'center',
  alignItems: 'center',
  borderBottom: '1px solid #e2e8f0'
}}>
  <img
    src="/medidose-logo.webp"
    alt="MediDose BD"
    style={{
      width: '100%',
      maxWidth: '340px',
      height: 'auto',
      objectFit: 'contain'
    }}
  />
</header>

      <main style={styles.main}>
        {activePage === 'pedi-dose' && (
          <section style={styles.panel}>
            <h2>Pedi Dose</h2>

            {pediCategories.map((category) => (
              <button
                key={category}
                style={styles.button}
                onClick={() => setPediCategory(category)}
              >
                {category}
              </button>
            ))}
          </section>
        )}
        {['Pedi Injectable', 'Pedi Syrup', 'Pedi Drops'].includes(pediCategory) && (
          <section style={styles.panel}>
            <h2>{pediCategory} Dose Calculator</h2>

            <button style={styles.button} onClick={() => setPediCategory('')}>
              Back
            </button>

            <h3>Select Medicine</h3>

            <select
              style={styles.input}
              value={pediMedicine}
              onChange={(e) => setPediMedicine(e.target.value)}
            >
              <option value="">Select Injectable Medicine</option>
              {pediCategoryMedicines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.generic_name}
                  </option>
                ))}
            </select>

            <h3>Patient Information</h3>

            

            <input
              style={styles.input}
              type="number"
              placeholder="Weight (kg)"
              value={pediWeight}
              onChange={(e) => setPediWeight(e.target.value)}
            />
            <button
              style={styles.button}
              onClick={() => {
                const result = calculatePediInjectableDose(
                  pediMedicine,
                  pediWeight,
                  rules,
                  isAdmin
                );
                setPediResult(result);
              }}
            >
              Calculate Dose
            </button>

            {pediResult !== null && (
              <div style={styles.item}>
                {pediResult.error ? (
                  <p style={{ color: 'red' }}>{pediResult.error}</p>
                ) : (
                  <>
                    <h3>Calculated Dose</h3>
                    <p>
                      Medicine:{' '}
                      <strong>
                        {pediCategoryMedicines.find(
                          (m) => String(m.id) === String(pediMedicine)
                        )?.generic_name || 'Selected Medicine'}
                      </strong>
                    </p>
                    <p>
                      Amount:{' '}
                      <strong>{pediResult.amount.toFixed(2)} {pediResult.amountUnit} per dose</strong>
                    </p>
                    {pediResult.amountUnit === 'mg' && pediResult.volume !== null && (
                      <p>
                        Volume:{' '}
                        <strong>
                          {pediResult.volume.toFixed(2)} mL per dose
                        </strong>
                      </p>
                    )}
                    <p>
                      Frequency:{' '}
                      {pediResult.rule.frequency_per_day == null
                        ? 'Not specified'
                        : Number(pediResult.rule.frequency_per_day) === 1
                        ? 'OD (Once daily)'
                        : Number(pediResult.rule.frequency_per_day) === 2
                        ? 'BD (Twice daily)'
                        : Number(pediResult.rule.frequency_per_day) === 3
                        ? 'TDS (Three times daily)'
                        : `${pediResult.rule.frequency_per_day} times/day`}
                    </p>
                    <p>Route: {pediResult.rule.route || 'Not specified'}</p>
                    <p>
                      Duration: {pediResult.rule.duration || 'Not specified'}
                    </p>
                    <p>Reference: {pediResult.rule.reference}</p>
                  </>
                )}
              </div>
            )}
          </section>
        )}
       {activePage === 'home' && (
  <section style={{ ...styles.panel, padding: '35px 25px' }}>
    <div style={{ textAlign: 'center', marginBottom: '35px' }}>
      <h1 style={{ fontSize: '32px', color: '#12345a' }}>
        Welcome to MediDose BD
      </h1>
      <p>Your Complete Medicine & Dose Reference Platform</p>
    </div>

    <h2>Explore Medical Resources</h2>

    <div style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
      gap: '18px'
    }}>
      <div style={homeCardStyle}>
        <h3>💊 All Drugs</h3>
        <p>Search medicines, brands and formulations.</p>
        <button style={styles.button}
          onClick={() => setActivePage('all-drugs')}>
          Explore Drugs
        </button>
      </div>

      <div style={homeCardStyle}>
        <h3>👶 Pediatrics</h3>
        <p>Pediatric medicines and dose references.</p>
        <button style={styles.button}
          onClick={() => setActivePage('pedi-dose')}>
          Explore Pediatrics
        </button>
      </div>

      <div style={homeCardStyle}>
        <h3>🧑 Adult Drugs</h3>
        <p>Adult medicine reference section.</p>
        <span>Coming Soon</span>
      </div>

      <div style={homeCardStyle}>
        <h3>🧮 Dose Calculator</h3>
        <p>Medicine dose calculation tools.</p>
        <span>Coming Soon</span>
      </div>

      <div style={homeCardStyle}>
        <h3>💧 Fluid Management</h3>
        <p>Pediatric and adult fluid management.</p>
        <span>Coming Soon</span>
      </div>

      <div style={homeCardStyle}>
        <h3>📋 Adult Dose</h3>
        <p>Adult dosing guidelines and references.</p>
        <span>Coming Soon</span>
      </div>
    </div>
  </section>
)}
        <section style={styles.panel}>
          <h2>Medicine Search</h2>

          <input
            style={styles.input}
            placeholder="Search by Generic, Brand, Alternative name, Strength..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          {filteredMedicines.map((m) => (
            <div key={m.id} style={styles.item}>
              {m.image_url && (
                <img src={m.image_url} alt={m.generic_name} style={{ width: '100%', maxWidth: 180, maxHeight: 160, objectFit: 'contain', borderRadius: 8, marginBottom: 8 }} />
              )}
              <strong>{m.generic_name}</strong>
              <p>
                {Array.isArray(m.brand_names) ? m.brand_names.join(', ') : ''}
              </p>
              <p>
                {m.formulation} | {m.strength}
              </p>
              <button
                style={styles.button}
                onClick={() => setSelectedMedicine(m)}
              >
                View Medicine
              </button>
            </div>
          ))}

          {filteredMedicines.length === 0 && (
            <p>No published medicine found.</p>
          )}
          <h3>Pediatric Dose Records</h3>

          {publicProtocols
            .filter((item) => {
              const searchText = [
                item.name,
                item.brand_names,
                item.search_terms,
                item.category,
                item.dose_category,
                item.medicine_form,
                item.strength,
              ]
                .filter(Boolean)
                .join(' ')
                .toLowerCase();

              return searchText.includes(search.trim().toLowerCase());
            })
            .map((item) => (
              <div key={item.id} style={styles.item}>
                <strong>{item.name || 'Name not available'}</strong>
                <p>Brand Names: {item.brand_names || 'N/A'}</p>
                <p>Alternative Names: {item.search_terms || 'N/A'}</p>
                <p>Dose Category: {item.dose_category}</p>
                <p>Medicine Form: {item.medicine_form}</p>
                <p>Strength: {item.strength || 'N/A'}</p>
                <p>Brand Names: {item.brand_names || 'N/A'}</p>
                <p>Alternative Names: {item.search_terms || 'N/A'}</p>
                <p>Dose: {item.dose_text || 'N/A'}</p>
                <p>Route: {item.route || 'N/A'}</p>
                <p>Frequency: {item.frequency || 'N/A'}</p>
              </div>
            ))}
        </section>

        {selectedMedicine && (
          <section style={styles.panel}>
            <h2>{selectedMedicine.generic_name}</h2>
            {selectedMedicine.image_url && (
              <img src={selectedMedicine.image_url} alt={selectedMedicine.generic_name} style={{ width: '100%', maxWidth: 280, maxHeight: 240, objectFit: 'contain', display: 'block', margin: '12px auto', borderRadius: 10 }} />
            )}
            <p>
              {selectedMedicine.formulation} | {selectedMedicine.strength}
            </p>

            <label>Patient weight (kg)</label>
            <input
              style={styles.input}
              type="number"
              min="0.01"
              step="any"
              value={weight}
              onChange={(e) => setWeight(e.target.value)}
              placeholder="Enter weight in kg"
            />

            <h3>Verified Dose Rules</h3>

            {selectedRules.length === 0 && (
              <p>No verified dose rule found for this medicine.</p>
            )}

            {selectedRules.map((r) => {
              const result = calculateDose(r);

              return (
                <div key={r.id} style={styles.item}>
                  <strong>Indication:</strong> {r.indication}
                  <p>
                    Dose: {r.dose_value} {r.dose_basis}
                  </p>
                  <p>Route: {r.route}</p>
                  <p>Frequency/day: {r.frequency_per_day}</p>
                  <p>Duration: {r.duration}</p>
                  <p>Reference: {r.reference}</p>
                  {result.error && (
                    <p style={{ color: 'red' }}>{result.error}</p>
                  )}
                  {result.amount !== undefined && (
                    <p>
                      Calculated amount:{' '}
                      <strong>{result.amount.toFixed(2)} {result.amountUnit} per dose</strong>
                      {result.amountUnit === 'mg' && result.volume !== null &&
                        ` (${result.volume.toFixed(2)} mL per dose)`}
                    </p>
                  )}
                </div>
              );
            })}

            <button
              style={styles.button}
              onClick={() => setSelectedMedicine(null)}
            >
              Close
            </button>
          </section>
        )}

        <section style={styles.panel}>
          <h2>Admin Login</h2>

          {!user ? (
            <form onSubmit={login}>
              <input
                style={styles.input}
                type="email"
                placeholder="Admin email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />

              <input
                style={styles.input}
                type="password"
                placeholder="Admin password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />

              <button style={styles.button} type="submit">
                Login
              </button>
            </form>
          ) : (
            <>
              <p>
                {isAdmin ? 'Admin access verified.' : 'You are not an admin.'}
              </p>
              <button style={styles.button} onClick={logout}>
                Logout
              </button>
            </>
          )}

          <p>{message}</p>
        </section>

        {user && isAdmin && (
          <section style={styles.panel}>
            <h2>Admin Dashboard</h2>
                        <h3>{editingMedicine ? 'Edit Medicine' : 'Add Medicine'}</h3>

            <form onSubmit={saveMedicine}>
              <input
                style={styles.input}
                placeholder="Generic name"
                required
                value={medicineForm.generic_name}
                onChange={(e) =>
                  setMedicineForm({
                    ...medicineForm,
                    generic_name: e.target.value,
                  })
                }
              />

              <input
                style={styles.input}
                placeholder="Brand names (comma separated)"
                value={medicineForm.brand_names}
                onChange={(e) =>
                  setMedicineForm({
                    ...medicineForm,
                    brand_names: e.target.value,
                  })
                }
              />

              <input
                style={styles.input}
                placeholder="Formulation"
                value={medicineForm.formulation}
                onChange={(e) =>
                  setMedicineForm({
                    ...medicineForm,
                    formulation: e.target.value,
                  })
                }
              />

              <input
                style={styles.input}
                placeholder="Strength"
                value={medicineForm.strength}
                onChange={(e) =>
                  setMedicineForm({
                    ...medicineForm,
                    strength: e.target.value,
                  })
                }
              />

              <label style={{ display: 'block', fontWeight: 'bold', marginTop: 8 }}>
                Medicine Image (JPG, PNG or WebP, max 5 MB)
              </label>
              <input
                style={styles.input}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const file = e.target.files?.[0] || null;
                  setMedicineImageFile(file);
                  setMedicineImagePreview(file ? URL.createObjectURL(file) : (medicineForm.image_url || ''));
                }}
              />
              {medicineImagePreview && (
                <div style={{ margin: '8px 0 14px' }}>
                  <img src={medicineImagePreview} alt="Medicine preview" style={{ width: '100%', maxWidth: 180, maxHeight: 160, objectFit: 'contain', border: '1px solid #ccd5df', borderRadius: 8 }} />
                  <button
                    style={styles.button}
                    type="button"
                    onClick={() => {
                      setMedicineImageFile(null);
                      setMedicineImagePreview('');
                      setMedicineForm({ ...medicineForm, image_url: '' });
                    }}
                  >
                    Remove Image
                  </button>
                </div>
              )}

              <button style={styles.button} type="submit">
                Save Medicine
              </button>

              {editingMedicine && (
                <button
                  style={styles.button}
                  type="button"
                  onClick={() => {
                    setEditingMedicine(null);
                    setMedicineForm(emptyMedicine);
                    setMedicineImageFile(null);
                    setMedicineImagePreview('');
                  }}
                >
                  Cancel
                </button>
              )}
            </form>
            <hr />

            <h3>Bulk Import</h3>

            <input
              type="file"
              accept=".json"
              style={styles.input}
              onChange={handleImportFile}
            />

            <button style={styles.button} type="button" onClick={previewImport}>
              Preview Import
            </button>
            <button
              style={styles.button}
              type="button"
              onClick={importPediatricData}
              disabled={importing}
            >
              {importing ? 'Importing...' : 'Import to Database'}
            </button>
            {importMessage && <p>{importMessage}</p>}
            {importPreview.length > 0 && (
              <div style={styles.panel}>
                <h4>Import Preview</h4>
                {importPreview.map((item, index) => (
                  <p key={index}>
                    {item.category}: {item.count}
                  </p>
                ))}
              </div>
            )}
            {importErrors.length > 0 && (
              <div>
                {importErrors.map((error, index) => (
                  <p key={index} style={{ color: 'red' }}>
                    {error}
                  </p>
                ))}
              </div>
            )}
            <h3>Pediatric Imported Records ({pediatricProtocols.length})</h3>
            <input
  type="text"
  placeholder="Search medicine, category, status..."
  value={pediatricSearch}
  onChange={(e) => setPediatricSearch(e.target.value)}
  style={styles.input}
/>

          {[
  { key: 'syrup', title: 'Syrup' },
  { key: 'injectable', title: 'Injectable' },
  { key: 'drops', title: 'Drops' },
  { key: 'nebulization', title: 'Nebulization' },
  { key: 'fluid', title: 'IV Fluid' },
  { key: 'anticonvulsant', title: 'Anticonvulsant' },
].map((group) => {
  const records = pediatricProtocols.filter((item) => {
    const matchesCategory =
      String(item.category || '').toLowerCase() === group.key;

    const matchesSearch = Object.values(item).some((value) =>
      String(value ?? '')
        .toLowerCase()
        .includes(pediatricSearch.trim().toLowerCase())
    );

    return matchesCategory && matchesSearch;
  });

  return (
    <div key={group.key}>
      <h3>
        {group.title} ({records.length})
      </h3>

      {records.map((item) => (
        <div key={item.id} style={styles.panel}>
          <p>
            <strong>{item.name || 'Name not available'}</strong>
          </p>

          <p>Category: {item.category}</p>
          <p>Dose Category: {item.dose_category || 'N/A'}</p>
          <p>Medicine Form: {item.medicine_form || 'N/A'}</p>
          <p>Strength: {item.strength || 'N/A'}</p>
          <p>Dose: {item.dose_text || 'N/A'}</p>
          <p>Status: {item.review_status}</p>
          <p>
            Publication: {item.published ? 'Published' : 'Not published'}
          </p>

          <button
            style={styles.button}
            type="button"
            onClick={() => editPediatricProtocol(item)}
          >
            Edit
          </button>

          <button
            style={styles.button}
            type="button"
            onClick={() => verifyPediatricProtocol(item)}
          >
            Verify
          </button>

          <button
            style={styles.button}
            type="button"
            onClick={() => publishPediatricProtocol(item)}
            disabled={item.review_status !== 'verified'}
          >
            Publish
          </button>

          <button
            style={styles.button}
            type="button"
            onClick={() => rejectPediatricProtocol(item)}
          >
            Reject
          </button>

          <button
            style={styles.button}
            type="button"
            onClick={() => deletePediatricProtocol(item)}
          >
            Delete
          </button>
        </div>
      ))}
    </div>
  );
})}

            <h3>Rejected List</h3>
            {pediatricProtocols.filter((item) => item.review_status === 'rejected').map((item) => (
              <div key={`rejected-${item.id}`} style={styles.item}>
                <strong>{item.name || 'Name not available'}</strong>
                <p>Rejected record</p>
                <button
                  style={styles.button}
                  type="button"
                  onClick={() => updatePediatricProtocol(item.id, { review_status: 'pending', published: false })}
                >
                  Restore to Pending
                </button>
              </div>
            ))}

            <h3>Medicine List</h3>

            {medicines.map((m) => (
              <div key={m.id} style={styles.item}>
                {m.image_url && <img src={m.image_url} alt={m.generic_name} style={{ width: 90, height: 75, objectFit: 'contain', display: 'block', marginBottom: 8 }} />}
                <strong>{m.generic_name}</strong>
                <p>{m.published ? 'Published' : 'Draft'}</p>
                <button style={styles.button} onClick={() => editMedicine(m)}>
                  Edit
                </button>
                <button
                  style={styles.button}
                  onClick={() => deleteMedicine(m.id)}
                >
                  Delete
                </button>
              </div>
            ))}
            <hr />

            <h3>{editingRule ? 'Edit Dose Rule' : 'Add Dose Rule'}</h3>

            <form onSubmit={saveRule}>
              <select
                style={styles.input}
                required
                value={ruleForm.dose_category}
                onChange={(e) =>
                  setRuleForm({
                    ...ruleForm,
                    dose_category: e.target.value,
                  })
                }
              >
                <option value="">Select Dose Category</option>
                <option value="adult">Adult Dose</option>
                <option value="pediatric">Pediatric (Child) Dose</option>
                <option value="neonatal">Neonatal Dose</option>
              </select>
              <select
                style={styles.input}
                required
                value={ruleForm.medicine_id}
                onChange={(e) =>
                  setRuleForm({
                    ...ruleForm,
                    medicine_id: e.target.value,
                  })
                }
              >
                <option value="">Select medicine</option>
                {medicines.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.generic_name}
                  </option>
                ))}
              </select>

              <input
                style={styles.input}
                placeholder="Indication"
                value={ruleForm.indication}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, indication: e.target.value })
                }
              />

              <input
                style={styles.input}
                type="number"
                min="0"
                step="any"
                placeholder="Dose value"
                required
                value={ruleForm.dose_value}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, dose_value: e.target.value })
                }
              />

              <select
                style={styles.input}
                value={ruleForm.dose_basis}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, dose_basis: e.target.value })
                }
              >
                <option value="mg/kg/day">mg/kg/day</option>
                <option value="mg/kg/dose">mg/kg/dose</option>
                <option value="mL/kg/day">mL/kg/day</option>
                <option value="mL/kg/dose">mL/kg/dose</option>
              </select>

              <input
                style={styles.input}
                type="number"
                min="1"
                placeholder="Frequency per day"
                value={ruleForm.frequency_per_day}
                onChange={(e) =>
                  setRuleForm({
                    ...ruleForm,
                    frequency_per_day: e.target.value,
                  })
                }
              />

              <input
                style={styles.input}
                type="number"
                min="0"
                step="any"
                placeholder="Maximum single dose (mg)"
                value={ruleForm.max_single_mg}
                onChange={(e) =>
                  setRuleForm({
                    ...ruleForm,
                    max_single_mg: e.target.value,
                  })
                }
              />

              <input
                style={styles.input}
                type="number"
                min="0"
                step="any"
                placeholder="Maximum daily dose (mg)"
                value={ruleForm.max_daily_mg}
                onChange={(e) =>
                  setRuleForm({
                    ...ruleForm,
                    max_daily_mg: e.target.value,
                  })
                }
              />

              <input
                style={styles.input}
                type="number"
                min="0"
                step="any"
                placeholder="Concentration (mg/mL)"
                value={ruleForm.concentration_mg_per_ml}
                onChange={(e) =>
                  setRuleForm({
                    ...ruleForm,
                    concentration_mg_per_ml: e.target.value,
                  })
                }
              />

              <input
                style={styles.input}
                placeholder="Route"
                value={ruleForm.route}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, route: e.target.value })
                }
              />

              <input
                style={styles.input}
                placeholder="Duration"
                value={ruleForm.duration}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, duration: e.target.value })
                }
              />

              <input
                style={styles.input}
                placeholder="Reference (Optional)"
                value={ruleForm.reference}
                onChange={(e) =>
                  setRuleForm({ ...ruleForm, reference: e.target.value })
                }
              />

              <button style={styles.button} type="submit">
                Save Dose Rule
              </button>

              {editingRule && (
                <button
                  style={styles.button}
                  type="button"
                  onClick={() => {
                    setEditingRule(null);
                    setRuleForm(emptyRule);
                  }}
                >
                  Cancel
                </button>
              )}
            </form>

            <h3>Dose Rule List</h3>

            {rules.map((r) => (
              <div key={r.id} style={styles.item}>
                <strong>{r.indication}</strong>
                <p>Status: {r.review_status}</p>
                <button style={styles.button} onClick={() => editRule(r)}>
                  Edit
                </button>

                {r.review_status !== 'verified' && (
                  <button
                    style={styles.button}
                    onClick={() => verifyDoseRule(r.id)}
                  >
                    Verify
                  </button>
                )}

                <button style={styles.button} onClick={() => deleteRule(r.id)}>
                  Delete
                </button>
              </div>
            ))}
          </section>
        )}
      </main>

      <footer style={styles.footer}>
        Educational reference only. Verify all doses with authoritative
        references and a qualified clinician before clinical use.
      </footer>
    </div>
  );
}

export default App;
