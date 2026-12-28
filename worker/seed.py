"""Apply schema and seed. Usage: python seed.py public|test [--reset]"""
import sys, csv, sqlite3, pathlib, re, json, datetime
from db import connect, norm
from psycopg import sql
ROOT = pathlib.Path(__file__).resolve().parent.parent
HOME = pathlib.Path.home() / "workspace"
schema = sys.argv[1] if len(sys.argv) > 1 else "test"
reset = "--reset" in sys.argv
if reset and not re.fullmatch(r"test[a-z0-9_]*", schema):
    sys.exit("Reset is permitted only for explicitly named test schemas")
c = connect(schema)
if reset:
    for t in ["agent_tasks", "rule_changes", "outreach_messages", "outreach_emails", "treg_spend", "scrape_runs", "dot_answer_queue", "form_captures", "answers", "app_settings", "events", "emails", "referrals", "resumes", "jobs", "companies", "meta"]:
        c.execute(sql.SQL("drop table if exists {}.{}").format(sql.Identifier(schema), sql.Identifier(t)))
c.execute((ROOT / "db/schema.sql").read_text().replace("create extension if not exists pgcrypto;", ""))
c.execute((ROOT / "db/migrations/008_server_only_access.sql").read_text())
c.execute((ROOT / "db/migrations/010_discovery_v4.sql").read_text())
c.execute((ROOT / "db/migrations/011_outreach_messages.sql").read_text())
c.execute((ROOT / "db/migrations/012_outreach_emails.sql").read_text())
c.execute((ROOT / "db/migrations/013_platform_features.sql").read_text())
c.execute((ROOT / "db/migrations/014_outreach_threads.sql").read_text())
CSV = sorted(HOME.glob("slack-files/*vishal_job_matches_2026-12-05_v2.csv"))[-1]
mi = sqlite3.connect(HOME / "linkedin_market_intel/data/03_aligned/market_intel.db")
jd = dict(mi.execute("select job_posting_id, description from jobs").fetchall())
meta = {r[0]: r[1:] for r in mi.execute("select job_posting_id, job_location, job_posted_date from jobs")}
WM = dict(mi.execute("select job_posting_id, work_mode from jobs").fetchall())
base_pdf = (HOME / "job_hunt/vishal_sharma_resume.pdf").read_bytes()
FIT = {r["id"]: round(float(r["fit"]) * 100) for r in csv.DictReader(open(HOME / "job_match/scored.csv"))}
STAGE = {"Apply now": "ready", "Tailor": "tailoring"}
n = 0
for r in csv.DictReader(open(CSV)):
    cn = r["company"].strip()
    cid = c.execute("""insert into companies(name, name_norm) values (%s,%s)
        on conflict (name_norm) do update set name=excluded.name returning id""", (cn, norm(cn))).fetchone()[0]
    jid_ext = r["job_posting_id"]; loc, posted = meta.get(jid_ext, (r["location"], r["posted"]))
    exp = r["experience_asked"].replace("?", "").strip("-") or None
    row = c.execute("""insert into jobs(company_id,title,platform,url,apply_url,external_id,location,work_mode,experience,match_pct,why_fit,gaps,
        jd_text,posted_at,applicants,easy_apply,is_open,stage,priority,resume_plan,created_by)
        values (%s,%s,'LinkedIn',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,true,%s,%s,%s,'dot')
        on conflict (url) do nothing returning id""",
        (cid, r["job_title"], r["linkedin_url"], r["linkedin_url"], jid_ext, loc, WM.get(jid_ext) if WM.get(jid_ext) not in (None, "Unspecified") else None,
         (exp + " yrs") if exp else None, FIT.get(jid_ext), r["why_fit"], r["gaps_or_notes"] or None, jd.get(jid_ext), posted or None,
         int(float(r["applicants_now"])) if r["applicants_now"] not in ("", "None") else None, r["easy_apply"] == "Yes",
         STAGE.get(r["status"], "saved"), int(r["priority"]), r["resume_to_use"])).fetchone()
    if not row: continue
    jid = row[0]; n += 1
    c.execute("insert into events(job_id,actor,type,detail) values (%s,'dot','created',%s)", (jid, json.dumps({"source": "LinkedIn scrape 2026-12-05"})))
    if r["status"] == "Apply now":
        c.execute("insert into resumes(job_id,label,filename,pdf,report) values (%s,'Base resume (current)','vishal_sharma_resume.pdf',%s,%s)",
                  (jid, base_pdf, "Current one-page resume fits this job as-is; no tailoring needed."))
if schema != "public" and (schema == "test" or "--fixtures" in sys.argv):
    c.execute("insert into resumes(label,filename,pdf) values ('Original outreach resume','vishal_sharma_resume.pdf',%s)", (base_pdf,))
    import subprocess
    facts = subprocess.run(["pdftotext", "-layout", str(HOME / "job_hunt/vishal_sharma_master_resume.pdf"), "-"], capture_output=True, text=True).stdout
    c.execute("""insert into app_settings(key, value) values ('profile', %s) on conflict (key) do update set value=excluded.value""",
              (json.dumps({"full_name": "Test Candidate", "email": "test@example.com", "city": "Mohali, Punjab", "notice_period": "30 days",
                           "current_ctc": "450000", "expected_ctc": "800000", "expected_ctc_only_when_asked": True, "relocation": "Yes, anywhere",
                           "total_experience": "About 1.5 years including internships", "why_change": "To grow with bigger technical challenges and stronger mentorship.", "resume_facts": facts}),))
    j = c.execute("select j.id from jobs j join companies c on c.id=j.company_id where c.name ilike 'Bain%%'").fetchone()[0]
    c.execute("""insert into referrals(job_id,name,title,linkedin_url,reason,message) values (%s,'Test Person','Software Engineer',
        'https://www.linkedin.com/in/test-person','LPU alumnus on the PEG team','Hi Test, I noticed you are on the PEG tech team at Bain. Would you be open to referring me?')""", (j,))
    c.execute("""insert into emails(gmail_msgid,job_id,from_addr,from_name,to_addr,subject,snippet,body_text,received_at,kind,needs_review,category,triage_state) values
        ('test-1',%s,'careers@bain.com','Bain Careers','candidate@example.com','Thank you for applying','We received your application',
         'We received your application. Our team will review it.',now() - interval '2 hours','applied_ack',false,'receipt','rules')""", (j,))
    c.execute("""insert into emails(gmail_msgid,job_id,from_addr,from_name,subject,snippet,body_text,received_at,kind,needs_review,category,triage_state,summary) values
        ('1883000000000000003',%s,'talent@bain.com','Bain Talent','Update on your application','Unfortunately we will not be moving forward',
         'Unfortunately we will not be moving forward with your application.',now() - interval '1 hour','rejection',true,'update','ai','Bain is not moving forward with this application.')""", (j,))
    c.execute("update jobs set follow_up_at=current_date - 1 where id=%s", (j,))
    c.execute("""insert into emails(gmail_msgid,from_addr,from_name,to_addr,cc_addr,subject,snippet,body_text,body_html,attachments,received_at,kind,needs_review,
        category,triage_state,summary,due_text,action_link) values ('1883000000000000001','priya@acme-talent.example','Priya Nair','Vishal Sharma <candidate@example.com>',
        'hiring@acme-talent.example','Online assessment for Software Engineer','Please complete the online assessment','Hi Vishal, please complete the online assessment.',
        '<p>Hi Vishal,</p><p>Please complete the <b>online assessment</b> by 10 Dec.</p><p><a href="https://www.hackerrank.com/test/acme-sde">Start the test</a></p><script>document.body.innerHTML="hacked"</script>',
        '[{"name":"Assessment_Guide.pdf","type":"application/pdf","size":20480}]',now(),'assessment',true,'action','ai',
        'HackerRank online assessment for Software Engineer, 90 minutes.','10 Dec 2026, 11:59 PM IST','https://www.hackerrank.com/test/acme-sde')""")
    c.execute("""insert into emails(gmail_msgid,from_addr,subject,snippet,body_text,received_at,kind,needs_review,category,triage_state) values
        ('1883000000000000002','resumenc@naukri.com','Vishal, recruiters can''t see you!!','Update your profile','Update your profile so recruiters can see you.',now() - interval '3 hours','other',false,'noise','rules')""")
    c.execute("""insert into emails(gmail_msgid,from_addr,subject,snippet,body_text,received_at,kind,needs_review,category,triage_state) values
        ('1883000000000000004','hr@pending.example','Next steps for your application','Could you share your availability','Could you share your availability this week?',now() - interval '30 minutes','other',true,'action','pending')""")
    c.execute("update jobs set salary_text='₹12 lakh–₹15 lakh/year',salary_source_url=url where id=%s", (j,))
    # Rules v4 fixtures: evidence on the Bain job, a recruiter contact, a run and Treg spend receipts.
    c.execute("""update jobs set source='ATS watchlist', apply_route='Employer ATS', requisition_key='lever:bain:fixture-1', open_status='open',
        open_evidence='listed on the employer''s live Lever board', open_checked_at=now() - interval '3 hours', fit_status='fit', experience_status='met',
        experience_evidence='0-2 years of experience building web applications', skills_matched=7, skills_total=8,
        also_on='[{"platform":"LinkedIn","url":"https://www.linkedin.com/jobs/view/1111111111"}]', discovered_run='20261212-090000',
        lead_url='https://www.linkedin.com/posts/test-hiring-post' where id=%s""", (j,))
    pm = c.execute("select j.id from jobs j join companies c on c.id=j.company_id where c.name ilike 'Postman%%'").fetchone()[0]
    c.execute("""insert into referrals(job_id,kind,name,title,linkedin_url,email,email_status,evidence,subject,message) values (%s,'recruiter','Riya Recruiter',
        'Talent Acquisition, Postman India','https://www.linkedin.com/in/riya-recruiter','riya.recruiter@postman.example','verified','Named recruiter on the job post',
        'Application: Software Engineer','Hi Riya, I applied for the Software Engineer role today. I build React and Node apps at Sifars. Resume attached.')""", (pm,))
    c.execute("""update referrals set linkedin_message='Hi Riya, I just applied for the Software Engineer role at Postman and saw you hire for the team. I build React and Node.js apps at Sifars. Happy to share my resume.',
        connect_note='Hi Riya, I just applied for the Software Engineer role at Postman. I build React and Node.js apps at Sifars and would love to connect.', hook='Talent Acquisition at Postman India'
        where name='Riya Recruiter'""")
    c.execute("""update jobs set outreach_status='{"checked_at":"2026-12-13T10:00:00Z","hiring":"found","hiring_note":"Recruiter confirmed current on LinkedIn","referrals":0,"referral_note":"No current engineers found on LinkedIn"}'
        where id=%s""", (pm,))
    c.execute("update referrals set is_alumni=true, tenure_months=14 where name='Test Person'")
    # Outreach page fixtures (13 Dec): emails, one-referral-per-company and a follow-up due. Test schemas only send in capture mode.
    va = c.execute("select j.id from jobs j join companies c on c.id=j.company_id where c.name ilike 'Vaiticka%%'").fetchone()[0]
    c.execute("update jobs set stage='applied', applied_at=now() where id=%s", (va,))
    c.execute("insert into resumes(job_id,label,filename,pdf,report) values (%s,'Tailored resume','vishal_sharma_vaiticka.pdf',%s,'**What changed:** React first.')", (va, base_pdf))
    c.execute("""insert into referrals(job_id,kind,name,title,linkedin_url,email,email_status,subject,message,linkedin_message,connect_note,hook,created_at) values
        (%s,'recruiter','Asha Catchall','Talent Acquisition','https://www.linkedin.com/in/asha-catchall','asha@vaiticka.example','catch_all','Application for React Developer – Vishal Sharma',
         'Hi Asha, I applied for the React Developer role.','Hi Asha, I applied for the React Developer role at Vaiticka.','Hi Asha, I applied for the React Developer role.','Talent Acquisition at Vaiticka', now() - interval '3 minutes'),
        (%s,'hiring_manager','Ben Verified','Engineering Manager','https://www.linkedin.com/in/ben-verified','ben@vaiticka.example','verified','Application for React Developer – Vishal Sharma',
         'Hi Ben, I applied for the React Developer role.','Hi Ben, I applied for the React Developer role at Vaiticka.','Hi Ben, I applied.','Engineering Manager at Vaiticka', now() - interval '2 minutes'),
        (%s,'referral','Ref Two','Software Engineer','https://www.linkedin.com/in/ref-two',null,null,null,null,'Hi Ref Two, would you refer me?','Hi Ref Two!','works with React', now() - interval '5 minutes'),
        (%s,'referral','Ref One','Software Engineer','https://www.linkedin.com/in/ref-one',null,null,null,null,'Hi Ref One, fellow LPU grad here. Would you refer me?','Hi Ref One!','LPU alumni', now() - interval '1 minute')""", (va, va, va, va))
    c.execute("update referrals set is_alumni=true where name='Ref One'")
    qu = c.execute("select j.id from jobs j join companies c on c.id=j.company_id where c.name ilike 'Qualys%%'").fetchone()[0]
    c.execute("update jobs set stage='applied', applied_at=now() - interval '8 days' where id=%s", (qu,))
    rid = c.execute("""insert into referrals(job_id,kind,name,title,email,email_status,subject,message,status,sent_at,followup_at) values
        (%s,'recruiter','Cara Followup','Recruiter','cara@qualys.example','verified','Application for Software Engineer – Vishal Sharma','Hi Cara, I applied.','sent',
         now() - interval '8 days', (now() at time zone 'Asia/Kolkata')::date - 1) returning id""", (qu,)).fetchone()[0]
    c.execute("""insert into outreach_emails(referral_id,job_id,kind,mode,status,to_addr,subject,body,message_id,sent_at,created_at) values
        (%s,%s,'first','capture','sent','cara@qualys.example','Application for Software Engineer – Vishal Sharma','Hi Cara, I applied.','capture-fixture',now() - interval '8 days',now() - interval '8 days')""", (rid, qu))
    c.execute("""insert into scrape_runs(run_id,started_at,finished_at,verified_fits,expanded,stats,sources,errors) values
        ('20261212-090000', now() - interval '5 hours', now() - interval '4 hours', 17, true, '{"found": 640, "unique": 512}',
         '{"ATS watchlist": {"found": 120, "passed": 30, "verified": 9, "ready": 6, "tailoring": 3, "verify": 0, "cost_usd": 0},
           "LinkedIn (Treg)": {"found": 150, "passed": 40, "verified": 6, "ready": 4, "tailoring": 2, "verify": 3, "cost_usd": 0.046},
           "LinkedIn post": {"found": 40, "passed": 6, "verified": 2, "ready": 1, "tailoring": 1, "verify": 4, "cost_usd": 0.004}}',
         '["Glassdoor: one page failed twice"]'),
        ('20261211-090000', now() - interval '1 day 5 hours', now() - interval '1 day 4 hours', 9, true, '{}', '{"ATS watchlist": {"found": 100, "verified": 9, "cost_usd": 0}}', '[]')""")
    c.execute("""insert into treg_spend(at,account,workstream,endpoint,http_status,charge_usd,outcome,run_id,source,dedupe_key) values
        (now() - interval '4 hours','company','discovery','harvestapi.linkedin.search.jobs',200,0.0005,'ok','20261212-090000','LinkedIn (Treg)','fx-1'),
        (now() - interval '4 hours','company','discovery','harvestapi.linkedin.job.get',200,0.045,'ok','20261212-090000','LinkedIn (Treg)','fx-2'),
        (now() - interval '4 hours','company','outreach','people.email.find',200,0.002,'ok','20261212-090000',null,'fx-3'),
        (now() - interval '4 hours','personal','discovery','litescrape.web.fetch',200,null,'ok','20261212-090000','Hirist','fx-4'),
        (now() - interval '40 days','company','research','hirebase.jobs.search',200,0.0225,'ok',null,null,'fx-5')""")
c.commit()
print(schema, "seeded jobs:", n, "| totals:", {t: c.execute(f"select count(*) from {t}").fetchone()[0] for t in ["companies", "jobs", "resumes", "referrals", "emails", "events"]})
