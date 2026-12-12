import { templateSchema, type FormTemplate } from "./template";

/** Built-in templates. Each is validated when the module loads, so a typo fails tests, not a patient visit. */

const yesNo = [
  { value: "yes", labelAr: "نعم", labelEn: "Yes" },
  { value: "no", labelAr: "لا", labelEn: "No" },
];

const RAW = [
  {
    key: "vitals",
    version: 1,
    titleAr: "العلامات الحيوية",
    titleEn: "Vitals",
    sections: [
      {
        titleAr: "القياسات",
        titleEn: "Measurements",
        fields: [
          {
            key: "bp_systolic",
            measurement: "bp_systolic",
            type: "number",
            labelAr: "الضغط الانقباضي",
            labelEn: "Systolic pressure",
            unit: "mmHg",
            min: 40,
            max: 300,
          },
          {
            key: "bp_diastolic",
            type: "number",
            labelAr: "الضغط الانبساطي",
            labelEn: "Diastolic pressure",
            unit: "mmHg",
            min: 20,
            max: 200,
          },
          {
            key: "pulse",
            measurement: "pulse",
            type: "number",
            labelAr: "النبض",
            labelEn: "Pulse",
            unit: "/min",
            min: 20,
            max: 250,
          },
          {
            key: "temperature",
            type: "number",
            labelAr: "الحرارة",
            labelEn: "Temperature",
            unit: "°C",
            min: 30,
            max: 45,
            decimals: 1,
          },
          {
            key: "weight",
            measurement: "weight",
            type: "number",
            labelAr: "الوزن",
            labelEn: "Weight",
            unit: "kg",
            min: 1,
            max: 400,
            decimals: 1,
          },
          {
            key: "height",
            measurement: "height",
            type: "number",
            labelAr: "الطول",
            labelEn: "Height",
            unit: "cm",
            min: 30,
            max: 250,
          },
          { key: "note", type: "text", labelAr: "ملاحظة", labelEn: "Note" },
        ],
      },
    ],
  },
  {
    key: "diagnosis",
    version: 1,
    titleAr: "التشخيص",
    titleEn: "Diagnosis",
    sections: [
      {
        titleAr: "التشخيص",
        titleEn: "Diagnosis",
        fields: [
          { key: "diagnosis", type: "longtext", labelAr: "التشخيص", labelEn: "Diagnosis", required: true },
          { key: "code", type: "text", labelAr: "رمز التصنيف (ICD)", labelEn: "ICD code", maxLength: 20 },
          {
            key: "certainty",
            type: "select",
            labelAr: "درجة التأكد",
            labelEn: "Certainty",
            options: [
              { value: "suspected", labelAr: "مشتبه", labelEn: "Suspected" },
              { value: "confirmed", labelAr: "مؤكد", labelEn: "Confirmed" },
            ],
          },
          { key: "notes", type: "longtext", labelAr: "ملاحظات", labelEn: "Notes" },
        ],
      },
    ],
  },
  {
    key: "physio_initial",
    version: 1,
    titleAr: "التقييم الأولي للعلاج الطبيعي",
    titleEn: "Physiotherapy initial assessment",
    sections: [
      {
        titleAr: "الشكوى",
        titleEn: "Complaint",
        fields: [
          {
            key: "complaint",
            type: "longtext",
            labelAr: "الشكوى الرئيسية",
            labelEn: "Main complaint",
            required: true,
          },
          { key: "onset", type: "date", labelAr: "تاريخ بدء الأعراض", labelEn: "Onset date" },
          {
            key: "pain_now",
            measurement: "pain_vas",
            type: "scale",
            labelAr: "شدة الألم الآن",
            labelEn: "Pain now",
            min: 0,
            max: 10,
            required: true,
            hintAr: "٠ لا ألم، ١٠ أشد ألم",
            hintEn: "0 no pain, 10 worst pain",
          },
          {
            key: "pain_worst",
            type: "scale",
            labelAr: "أشد ألم خلال أسبوع",
            labelEn: "Worst pain this week",
            min: 0,
            max: 10,
          },
          {
            key: "aggravating",
            type: "multiselect",
            labelAr: "ما يزيد الألم",
            labelEn: "Aggravating",
            options: [
              { value: "movement", labelAr: "الحركة", labelEn: "Movement" },
              { value: "rest", labelAr: "الراحة", labelEn: "Rest" },
              { value: "night", labelAr: "الليل", labelEn: "Night" },
              { value: "load", labelAr: "حمل الأوزان", labelEn: "Lifting" },
            ],
          },
        ],
      },
      {
        titleAr: "الفحص",
        titleEn: "Examination",
        fields: [
          {
            key: "rom_flexion",
            measurement: "rom_flexion",
            type: "number",
            labelAr: "مدى الحركة: ثني",
            labelEn: "ROM: flexion",
            unit: "°",
            min: 0,
            max: 200,
          },
          {
            key: "rom_extension",
            measurement: "rom_extension",
            type: "number",
            labelAr: "مدى الحركة: بسط",
            labelEn: "ROM: extension",
            unit: "°",
            min: 0,
            max: 100,
          },
          {
            key: "strength",
            type: "scale",
            labelAr: "قوة العضلة (٠–٥)",
            labelEn: "Muscle strength (0–5)",
            min: 0,
            max: 5,
          },
          { key: "swelling", type: "select", labelAr: "تورّم", labelEn: "Swelling", options: yesNo },
          { key: "findings", type: "longtext", labelAr: "ملاحظات الفحص", labelEn: "Findings" },
        ],
      },
      {
        titleAr: "الخطة",
        titleEn: "Plan",
        fields: [
          {
            key: "sessions_planned",
            type: "number",
            labelAr: "عدد الجلسات المقترح",
            labelEn: "Suggested sessions",
            min: 1,
            max: 60,
            decimals: 0,
          },
          { key: "plan", type: "longtext", labelAr: "خطة العلاج", labelEn: "Treatment plan" },
        ],
      },
    ],
  },
  {
    key: "physio_followup",
    version: 1,
    titleAr: "متابعة جلسة علاج طبيعي",
    titleEn: "Physiotherapy follow-up",
    sections: [
      {
        titleAr: "الجلسة",
        titleEn: "Session",
        fields: [
          {
            key: "pain_now",
            measurement: "pain_vas",
            type: "scale",
            labelAr: "شدة الألم الآن",
            labelEn: "Pain now",
            min: 0,
            max: 10,
            required: true,
          },
          {
            key: "rom_flexion",
            measurement: "rom_flexion",
            type: "number",
            labelAr: "مدى الحركة: ثني",
            labelEn: "ROM: flexion",
            unit: "°",
            min: 0,
            max: 200,
          },
          {
            key: "progress",
            type: "select",
            labelAr: "التقدم",
            labelEn: "Progress",
            options: [
              { value: "better", labelAr: "أفضل", labelEn: "Better" },
              { value: "same", labelAr: "كما هو", labelEn: "Same" },
              { value: "worse", labelAr: "أسوأ", labelEn: "Worse" },
            ],
          },
          { key: "done", type: "longtext", labelAr: "ما تم في الجلسة", labelEn: "What was done" },
        ],
      },
    ],
  },
  {
    key: "dental_history",
    version: 1,
    titleAr: "التاريخ الطبي للأسنان",
    titleEn: "Dental medical history",
    sections: [
      {
        titleAr: "الصحة العامة",
        titleEn: "General health",
        fields: [
          {
            key: "conditions",
            type: "multiselect",
            labelAr: "أمراض مزمنة",
            labelEn: "Chronic conditions",
            options: [
              { value: "diabetes", labelAr: "سكري", labelEn: "Diabetes" },
              { value: "hypertension", labelAr: "ضغط", labelEn: "Hypertension" },
              { value: "heart", labelAr: "قلب", labelEn: "Heart disease" },
              { value: "asthma", labelAr: "ربو", labelEn: "Asthma" },
            ],
          },
          {
            key: "pregnant",
            type: "select",
            labelAr: "حامل",
            labelEn: "Pregnant",
            options: yesNo,
            forSex: "female",
          },
          {
            key: "blood_thinners",
            type: "select",
            labelAr: "أدوية مميّعة للدم",
            labelEn: "Blood thinners",
            options: yesNo,
          },
          {
            key: "last_dentist_visit",
            type: "date",
            labelAr: "آخر زيارة لطبيب أسنان",
            labelEn: "Last dentist visit",
          },
          {
            key: "complaint",
            type: "longtext",
            labelAr: "سبب الزيارة",
            labelEn: "Reason for visit",
            required: true,
          },
        ],
      },
    ],
  },
] as const;

export const TEMPLATES: Record<string, FormTemplate> = Object.fromEntries(
  RAW.map((r) => {
    const t = templateSchema.parse(r);
    return [t.key, t];
  }),
);

export const getTemplate = (key: string): FormTemplate | null => TEMPLATES[key] ?? null;
