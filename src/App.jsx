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
