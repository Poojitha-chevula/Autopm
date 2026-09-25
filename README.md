# AutoPM

AI-powered academic project management for engineering institutions.

## Stack

- React, TypeScript, Vite, Tailwind CSS
- React Router
- Supabase Auth, PostgreSQL, and Storage (optional for demo)
- Local demonstration store so the MVP runs without cloud credentials

## Run

```bash
npm install
npm run dev
```

Open the printed local URL. Demo password for seeded accounts: `Demo@123`

| Role | Email |
| --- | --- |
| Major Project Coordinator | major@autopm.edu |
| Mini Project Coordinator | mini@autopm.edu |
| Faculty Guide | faculty@autopm.edu |
| Team Lead | lead@autopm.edu |
| Student | student@autopm.edu |
| HOD | hod.cse@autopm.edu |
| Principal | principal@autopm.edu |
| Administrator | admin@autopm.edu |

## Team formation sample

Download `public/sample_students.csv` from the Team Formation screen (Sample CSV button). The file contains 32 valid fictional students plus invalid rows for validation demos. No real student data is included.

## Supabase

1. Create a project and copy the URL and **anon** key into `.env` (see `.env.example`). Never put the service role key in the frontend.
2. Run `supabase/schema.sql` in the SQL editor.
3. Create a Storage bucket named `project-files` for PDF, DOCX, PPTX, images, and ZIP.

Without those values, AutoPM uses the in-browser demo database so you can still present the full workflow.
