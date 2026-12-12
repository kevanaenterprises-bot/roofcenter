# Roof Center

Software for a roofing company, started from a copy of Dent Center (kevanaenterprises-bot/DentCenter).
The rest of this file still describes Dent Center and will be rewritten as the roofing pieces go in.

## Many companies, one console

Roof Center is sold to roofing companies. Every company logs in at the same address, and each one has its own data.

- **Companies and IDs:** `DATA_DIR/platform.db` lists the companies (each has an ID) and which company every username
  belongs to. Each company's data is its own database file, `DATA_DIR/companies/<id>/fleet.db`, with its own backups next
  to it and its files under `c<id>/` in storage. Usernames are unique across all companies, so the login page needs only
  a username and password.
- **How separation works (src/tenancy.js):** the session cookie carries the company ID; every request runs inside that
  company, and `db` everywhere in the code uses that company's database. A request can't reach another company's file.
  In-memory lists keyed by user or job number use `TENANCY.CompanyMap` / `CompanySet`.
- **Tables:** modules create their tables at startup in a fresh template database; every company database is then
  brought up to it (new tables, columns, indexes, triggers; starting rows copied into empty tables). A one-off data fix
  written as an `UPDATE` at startup only runs on the template — write it as a per-company step instead.
- **Background jobs** started at startup (backups, storm alerts, reminders, trash, scheduled checks) run once per company.
- **The owner company** (`PLATFORM_COMPANY_ID`, default 1) is yours: its admins get **Admin → Companies** to add a
  roofing company (with its first admin login) and pause or resume one. The server-wide `MAILBOX_*` mailboxes belong
  to the owner company only.
- **Cameras and computer monitoring are per company.** Each company's admin connects its own UniFi Protect recorder on
  the Cameras page (key stored encrypted in its settings), and makes its own monitoring agent key on the Monitoring
  page (Set up the agent). The agent key picks the company its computers report to (`agent_keys` in platform.db keeps
  only a fingerprint). The older `UNIFI_*` / `MON_API_KEY` variables still work for the owner company.
- **Company profile (src/brand.js):** each company sets its name, logo, address, phone, license, tax ID, where insurance
  checks go and its sign-up form wording under **Settings → Company profile**. Forms, PDFs, letters and emails use it.
- First start with no companies: company 1 and its `admin` login (password = `APP_PASSWORD`) are created. An older
  single-company `DATA_DIR/fleet.db` is moved in as company 1.

## Billing (src/billing.js)

$799 a month per company, unlimited users, 30-day free trial with the card taken up front (Stripe charges on its own
when the trial ends). Change with `ROOFCENTER_PRICE_CENTS` / `ROOFCENTER_TRIAL_DAYS`.

- Roofers sign themselves up at `/signup` (company + their admin login, then Stripe Checkout), or you add them on
  **Admin → Companies** and send a **Payment link** (or **Make free**). Each company's admin has **Admin → Billing**
  (start the trial; Manage billing opens Stripe's own page for the card, invoices and cancelling).
- A company that isn't paid up keeps its data but can't use the app: admins only get Billing, everyone else sees
  "account paused". Allowed: trialing, active, past_due (Stripe still retrying), comped (free). The owner company is
  always free.
- Stripe setup (Railway variables on the roofcenter service):
  1. `STRIPE_SECRET_KEY` — Stripe dashboard → Developers → API keys (start with the test key `sk_test_…`).
  2. Stripe dashboard → Developers → Webhooks → Add endpoint: `https://<your domain>/api/stripe/webhook`, events
     `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`,
     `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`,
     `invoice.payment_failed`. Put its signing secret in `STRIPE_WEBHOOK_SECRET` (`whsec_…`).
  3. Stripe → Settings → Billing → Customer portal: turn it on (lets customers update cards and cancel).
  4. Optional `PUBLIC_URL` (e.g. `https://app.roofcenter.com`) for the links Stripe sends people back to.

## Where the conversion stands

Done (first pass):
- Name changed to Roof Center in the console, phone apps, PDFs and emails (the public website in `public/site/` is not done yet).
- Removed: Google Sheet two-way sync, Google Drive folder sync, the sync watchdog, dent count sheets, the PDR price chart
  and dent matrix pages, the replace-cost check, and the CCC EMS estimate writer.
- The console menu has no Fleet section; Jobs, Sales, Crews, Accounting and Admin remain. Home is the start page.
- Labels: RTW is "Ready to build", Parts is "Materials", Pickup calendar is "Calendar".

Done (second pass):
- **Xactimate and Symbility estimates** (`src/xactpdf.js`): import the carrier's estimate or supplement PDF from Customers
  (🧾 Import insurance estimate), from a job, or just drop it on the job's Documents. It fills the insured, property,
  phone, email, carrier, claim #, policy #, date of loss, adjuster (name, phone, email), deductible, RCV, ACV,
  recoverable depreciation, O&P, squares and pitch, matching an existing job by claim # or property address. RCV, ACV,
  depreciation and O&P always take the newest estimate; everything else only fills blanks unless "Replace" is ticked.
  Every estimate is kept on the job under **Insurance estimates** with its line items, and each one shows what
  changed from the one before (lines added / removed / changed). A newer estimate that pays more marks the oldest
  supplement still waiting on the carrier as approved with the difference. The printed totals are re-added (lines vs
  line item total, RCV − depreciation = ACV, ACV − deductible = net claim) and flagged if they don't add up. Another
  claim's estimate dropped on the wrong job is refused. Xactimate's .ESX file is encrypted by Verisk, so the PDF is
  what's read. The CCC readers are still there as a fallback for any PDF that isn't Xactimate or Symbility.
- **Measurement reports** (`src/measurepdf.js`): EagleView, Hover, GAF QuickMeasure, RoofSnap and Roofr PDFs are read
  into area, squares (with the suggested waste), pitch, stories, facets and the linear feet of ridges/hips, valleys,
  rakes, eaves and flashing. Fills SQUARES, PITCH and STORIES where blank.
- **Roofing records** (`src/roofing.js`, `public/roofing.js`): a tabbed card on every job and a page for each across
  all jobs (Still open / All), each in the menu: Supplements (fill SUPP1–3), Mortgage checks, Measurements, Proposals
  (good / better / best, branded PDF, accepting one sets the price and CONTRACT SIGNED), Permits (fills PERMIT #),
  Dumpsters & deliveries, Lien waivers, Warranties (end date worked out), Service tickets (with or without a job),
  Sub insurance (GL / workers' comp expiry warnings) and Commissions (admin only: plans per rep — % of profit, % of
  contract or flat — a report of what each rep earned per job from the checks and job costs, and a record of what's
  owed / paid). Each kind is described once in `KINDS`; the tables, routes and forms come from that description.

- **Hover phone scans** (`src/hover.js`): from a job's Measurements tab, **📱 Send Hover scan** texts a rep (or the
  homeowner) a link; they take about 8 photos in the Hover app, and when Hover finishes the 3D model the roof
  measurements and the measurement PDF land on the job by themselves (webhook, plus a check every 10 minutes).
  Setup: each company connects its own Hover account under **Settings → Hover** (the email they log in to Hover with,
  then Connect). The Hover integration's client ID / secret come from Railway variables `HOVER_CLIENT_ID` /
  `HOVER_CLIENT_SECRET` (one Roof Center integration for every company), or a company can paste its own. The
  integration's redirect URL is `https://<your domain>/api/hover/callback`, and `APP_URL` must be the public https
  address so Hover can send updates. `test/fake-hover.js` is a stand-in Hover for trying it without an account.
  In the canvassing app, a door the rep signed up (and the "Job created" screen right after) has **📐 Measure the
  roof**: *Scan it myself now* sends the scan to the rep's own Hover login and opens the Hover app, or *Send the link
  to …* has Hover email / text the homeowner. The squares and pitch show on the door when Hover is done, and the rep
  gets a phone notification. Only the rep who signed the door up (or the office) can scan it; reps need an email on
  their login (Users page).
- **Material calculator** (`src/materials.js`): **📦 Materials & price** on any measurement turns it into an order list
  (shingle bundles with waste, starter, hip & ridge, drip edge, ice & water, underlayment, ridge vent, pipe boots,
  step flashing, nails, sealant, dumpster size) and labor (install, tear-off per layer, steep and 2-/3-story charges),
  priced three ways (good / better / best shingles) at the company's margin, and makes the proposal in one click.
  Each company puts in its own supplier prices, labor rates, margin and rules on **Material prices** (Sales / Admin).

- **Car leftovers cleaned up** (third pass): the job page no longer shows the car work order or the parts / body shop
  requests; Settings lost oil changes, "when to get rid of a car", rental billing, valet notifications, body-shop and
  dealer forms, the condition-report sign-off and new-vehicle defaults; the Rental fleet, Cars for sale and car-parts
  Materials pages are gone from the menu and their addresses go Home; Upload is job-only with roofing folders.
  Users: roles are Crew, Sales rep, Office and Admin, and "Does inspections" replaces "Also a valet" (it still uses the
  `valet` fields underneath, so appointments assigned before keep working). The phone app at `/driver` is the crew app:
  crews see "My jobs" with the address, roof details and directions instead of a car; office staff and inspectors see
  their appointments and the time clock (the valet condition reports, walk-ins and Cars board are gone). Returns are
  material returns to the supplier. Sales stats say SIGNED instead of CARS. A new company's starting chart of accounts
  is roofing (Trucks – … instead of Fleet – …). Database columns and tables from Dent Center are kept, so no data was
  removed; the server code behind the hidden car screens is still there and can be deleted later.

Still to do:
1. Delete the server code behind the hidden car screens (vehicles, rentals, condition reports, VIN, CCC/Mitchell readers, dealer parts orders).
2. Wind reports in Storm finder.
3. Rewrite the public website and the sign-up / authorization forms for roofing.
4. Crew pay per square (the usual way roofing crews are paid).

---

# Dent Center (original notes)

Software for running Dent Center's hail-repair operation. It has three parts:

- **Office console** (`/`): rental fleet maintenance and costs, customer jobs, valet assignments, signed condition reports, canvassing, and users.
- **Valet app** (`/driver`): a phone web app. Valets photograph each car, note existing damage, and get the customer's and their own signature on the phone. It then creates a PDF report.
- **Canvassing app** (`/canvass`): a phone web app for door-to-door sales reps, like SalesRabbit. See [Canvassing](#canvassing).

## Logins and roles

| Role | Can use |
|---|---|
| **Admin** | Everything, including Users, Settings, Cameras, Labor and Accounting |
| **Office** | Jobs and the fleet |
| **Valet** | The valet app, and only the jobs assigned to them. On a computer: My jobs, the Schedule, the Cars board and Messages |
| **Tech** | The tech screens in the phone app, only for the cars where they're the Tech. On a computer: My cars and Messages |
| **Rep** | The canvassing app: the door map, their follow-ups and sign-ups, and the leaderboard. On a computer: My sales. Reps can't open the Customers grid. |

**Office people who also drive.** On **Users**, an Office or Admin login has an **Also a valet** box. Tick it and that person shows up in the valet list on the pickup calendar and the Customers sheet, gets the pickup notifications, and sees their pickups under **My jobs** in the phone app at `/driver`, while keeping their full Office (or Admin) access. One login does both jobs.

**One login, phone and computer.** Valets, techs and reps use the same username and password everywhere. Logging in at the console address on a computer opens their own desktop pages; on a phone it opens their phone app as before. The phone apps' ⋯ menu has **Desktop view**, and `/?desktop` forces the desktop pages on any screen. The desktop pages show only what that person already sees on their phone:
- **Techs — My cars:** each car's repair order lines with **▶ Work on this** / **✓ Done**, the labor timer (Start / Stop), task status, check-in photos, parts orders and body shop requests, and the job chat. No dollar amounts, customer contact or insurance details.
- **Valets — My jobs:** their pickups and returns with the customer's phone and a map link, the state of each condition report (with PDFs once signed) and the job chat. **Schedule:** the week's pickups; theirs open the job, other valets' show only the time slot, city and valet. **Cars board:** every rental car by stage; they can mark one Dirty, Detailed or Out of service. Photos and signatures still happen in the phone app.
- **Reps — My sales:** today's and this week's numbers, their sign-ups and where each car is in the repair, follow-ups with phone numbers, the leaderboard, and a button that opens the canvassing map.

On first start, the server creates the login **`admin`**, using your `APP_PASSWORD` as the password. Log in with it, then go to **Users** to add office staff and valets. Change the admin password under your name in the menu.

## How a job works

1. The office creates a **job** with the customer, address, insurance claim number and the customer's car. Then it assigns a **rental car** from the fleet and a **valet**.
2. The valet opens `/driver` on their phone and sees the job under **My jobs**, with buttons to call, text or get directions.
3. Each job has up to four **condition reports**:
   1. **Rental drop-off:** the rental car, before handing it over
   2. **Customer car pickup:** the customer's car; note anything that is *not* hail damage
   3. **Customer car return:** the repaired car going back to the customer
   4. **Rental car return:** the rental car coming back
4. For each report, the valet:
   - takes the 8 walk-around photos (front, sides, rear, windshield, dash and interior)
   - adds close-ups of any existing damage, with where it is and a description
   - enters the odometer reading and fuel level
5. On the sign-off screen, the customer reads the statement and signs with a finger, and then the valet signs. The phone also records the GPS location.
   - **Insurance (customer car pickup):** the walk-around screen has an **Insurance** card with the insurance company (a dropdown from the office's insurer list, or *Other* to type one in), **Policy #** and **Claim #**, filled in from the job. Changes save to the job right away and show in its history as made in the valet app. The walk-in form has the same fields.
   - **Customer car pickup on a job with no signed authorization yet** (one wasn't signed at the door in the canvassing app, and the office hasn't uploaded one): the sign-off screen also shows the **repair authorization & direction to pay**, and the customer signs it separately. The valet taps the shop the car is going to — **Addison, TX** (15200 Midway Rd) or **Phoenix, AZ** (2510 W Dunlap Ave Suite #100) — and that address prints as the repair facility on the direction to pay. The server builds the same one-page signed form the canvassing app makes, saves it to the job's Documents as *Authorization / direction to pay*, and emails it to the customer along with the condition report.
6. The server then:
   - creates a **PDF**: page 1 has the details, a damage list and both signatures, and the photos follow
   - saves it to the job
   - emails it to the customer
   - records a SHA-256 fingerprint of the PDF, which shows whether it has been changed later
   - moves the job's status forward
   - updates the rental car's odometer
7. A signed report is **locked** and can't be edited. Only an admin can delete one.

To install the valet app, open `https://your-app/driver` on the phone and choose "Add to Home Screen".

## Messaging

- **Job conversations.** Every job page has a conversation panel, and the valet app has a **Message the office about this job** button. Messages are saved with the job forever. Office staff and the job's assigned valet can see them, and other valets can't.
- **Direct messages.** Under **Messages** (office) or the 💬 button (valet app), choose a person from the dropdown to message them. Only the two people in a conversation can see it.
- **Live delivery.** New messages appear instantly. You'll see an unread count in the menu or header and a pop-up notice. This uses a live connection between the server and each open browser, so no refresh is needed.
- **Search.** The search box on the Messages page looks through every message you're allowed to see: words, the customer's name or a job number (e.g. `J-1001` or `1001`). Click a result to open that conversation with the message highlighted.

Notifications only reach a phone while the valet app is open. Phone notifications while the app is closed would be the next thing to add.

## The menu: Home and sections

For office and admin logins, the top menu is split into sections so nobody sees every page at once. Click a section (**Jobs**, **Sales**, **Techs**, **Accounting**, **Fleet**, **Admin**) and a short list of its pages opens; click a page to go there. **🏠 Home** (also the logo) shows the same sections as big tiles, with a few live numbers on the Jobs tile (active, not started, in progress, ready to deliver; click one to open the Customers sheet on that tab). Office and admin start on Home after logging in.

Each section is one team's toolbox, so some pages are in more than one section. It's the same page whichever section you open it from.

| Section | Pages |
|---|---|
| 🚗 **Jobs** | Customers, RTW, Pickup calendar, Rental fleet, Parts, Returns, Paperwork, Upload |
| 📣 **Sales** | Canvassing, Storm finder, Sales stats, Customers, Pickup calendar, Rental fleet |
| 🔧 **Techs** | RTW, Parts, Returns, Labor, Time clock |
| 💵 **Accounting** | Accounting, Receipts, Customers, Rental fleet, Returns, Paperwork, Upload, Labor, Time clock |
| 🚙 **Fleet** | Rental fleet, Cars for sale |
| ⚙️ **Admin** | Users, Settings, Cameras, Monitoring |

Accounting, Labor, Time clock and everything under Admin are for admins only; office logins don't see them (and don't see the Admin section). **Messages**, **⏱ Clock in**, **Ask Penny** (the yellow button), your name and **Log out** stay on the top bar. On a phone the sections wrap onto two rows and a section's pages open as a full-width list.

Where a page used to be in the top menu: **Customers** → Jobs; **Fleet** is now **Rental fleet** (Jobs, Sales, Accounting or Fleet); **Sales** (rental cars being sold) is now **Cars for sale** under Fleet; **Calendar** is **Pickup calendar** (Jobs or Sales).

## Car status and paperwork status

The old CURRENT TASK STATUS column is split in two, so a car can be finished while its paperwork is still being chased:

- **CAR STATUS**: where the car is in the shop. VEHICLE NOT AT SHOP → NEEDS SCOPE → NEEDS ESTIMATE WRITTEN → RTW (ready to work) → ASSIGNED TO TECH → REPAIR STARTED → WAITING ON PARTS → PDR COMPLETE → NEEDS BODY SHOP → AT BODY SHOP → TRIM-OUT → WASH/INSPECT → READY TO DELIVER → DELIVERED, plus NEEDS ATTENTION, DO NOT REPAIR, TOTAL LOSS and WARRANTY REPAIR. Techs set this one from the phone app.
- **PAPERWORK STATUS**: one dropdown for the person who does both insurance paperwork and accounting, with the choices under two headings. **Paperwork (insurance):** claim, estimate and content sent, inspection, adjuster, supplements. **Accounting:** payment status, proof of payment, collect from customer, waiting on check, invoice, rental bill, total loss fees. **PAPERWORK COMPLETE** closes the job out (ticking it clears the rest).
- **Colors mean something.** Car status: gray = not here yet, light blue = intake, yellow = ready to work, blue = being worked on, orange = stuck waiting, purple = body shop, teal = finishing, green = ready to deliver / delivered, red = stop (needs attention, do not repair, total loss), pink = warranty. Paperwork: purple = insurance, gold = accounting; the darker shade is something we need to do, the lighter shade is sent / waiting on someone else; green = complete.
- **Tabs on the Customers sheet:** **📄 Paperwork open** = delivered cars whose paperwork isn't complete (they stay here after GONE until someone ticks PAPERWORK COMPLETE). **💵 Money to collect** = any job with something under Accounting. Both are also in the menu: Accounting → Money to collect / Paperwork open, and Jobs → Paperwork open. The Accounting tile on Home counts them.
- **Edit the choices** (names, colors, and for paperwork which heading they're under) on Customers → Edit dropdown lists.
- **The split itself** is done once by an admin: **Settings → Car status & paperwork status → Split task status**. It shows every job's old status next to what it becomes, then **Apply**. **Undo** is there afterwards. With the Google Sheet connected, first update the sheet's script and run **Dent Center → Set up CAR STATUS + PAPERWORK STATUS columns** in the sheet: it renames CURRENT TASK STATUS to CAR STATUS on every month tab, adds PAPERWORK STATUS next to it, and sets both dropdowns and colors. After the split, an old status typed on the sheet is turned into the new ones automatically.

**PARTS ORDERED / PARTS ETA.** Two columns on the Customers sheet (and on the Google Sheet's job tabs, e.g. MASTER) filled in from the job's latest parts order: when it was ordered and by whom (*12/8/26 9:47 AM MH*, set the first time the order is marked Ordered, from any screen or the sheet's PARTS tab, and kept after the parts arrive), and the ETA typed on the order, which becomes *HERE 12/10* once the parts are received. *NOT ORDERED YET* = requested but not ordered; *(+1 more)* = the job has more than one order. They're read-only: change the order itself (Parts orders, or the PARTS tab).

**Parts ordered → the job's chat.** When a parts order is marked Ordered (on the job, the Parts orders page, an emailed dealer order, or by coloring / typing on the sheet's PARTS tab), a minute later a message goes into the job's chat: *🔩 Parts ordered — F301 · 2020 Honda Accord*, the parts, when and who ordered, and the ETA and dealer if they've been filled in by then. The car's techs (TECH column, and the tech named on the order) get it as a phone notification, like *Parts arrived*. Once per order; orders already Ordered before this was added don't get one. `PARTS_MSG_DELAY_MS` changes the one-minute wait.

## Customers grid (replaces the tracking spreadsheet)

**Customers** in the menu is the company's Excel tracking sheet, with the same 42 columns in the same order. Each row is one job.

- **Editing:** click any cell to change it. The change saves instantly and **appears on everyone else's screen right away**, flashing yellow. Tab moves to the next cell, Enter saves and Esc cancels.
- **Dropdowns:**
  - **Valet:** your valet logins
  - **Rental:** your fleet; ready cars are labeled
  - **Insurance:** from **Vendors**
  - **Car status** and **Paperwork status** (these used to be one column, CURRENT TASK STATUS; see "Car status and paperwork status" below). **Tick as many as apply** in either. Each choice shows as its own colored tag.
  - **1ST/2ND** and **Rental Coverage / DNP** (Yes/No)
  - **Sales Person, Tech, Estimate Written By, Assistant, Scoped By, Deductible and Payment Status** suggest from their lists but still let you type something new.
- **NO (the sales person's car count):** filled in automatically when a job gets a SALES PERSON and NO is empty: that person's highest NO + 1 (their 1st car is 1, their 2nd is 2…). Names match regardless of capitals (Bryan = BRYAN). It works the same from the grid, the job form, a canvassing sign-up and the Google Sheet. A number that's already there is never changed, and you can still type over it.
- **Calendar pop-ups:** Date In, DOL, Completed, Trim Out, B/S, Wash/Inspect, RTD, Gone, Come Back, Checks Received, Rental Payment and Return Date.
- **Automatic (⚡) columns:**
  - **Date In** fills in when the customer car pickup report is signed.
  - **Gone** fills in when the customer car return report is signed.
  - **Return Date** fills in when the rental return report is signed.
  - **Rental Days** counts from the rental drop-off to the return, and keeps counting (shown in orange) while the customer still has the car.
- **Your own columns:** **☰ Columns** lets each person tick the columns they want, or start from a quick view (Sales, Shop, Office/billing, Valet/delivery). You can also drag column edges to resize. It's all saved to your login. Job #, Valet, First and Last Name stay pinned when scrolling sideways.
- **Start job:** each row has a green **▶ Start** button in the **STARTED** column (also on the job's Customer file, and in the tech app). Click it when work on the car begins. It records today's date, sets **CURRENT TASK STATUS** to **REPAIR STARTED** (the same happens the first time a tech starts their labor timer on the car), and the car then stays under **🔧 In progress** no matter how its task status changes, until it's delivered (Gone date filled in, or a DELIVERED status). To undo, click the date and clear it.
- **Finding jobs:** search, **🔍 Filter list by status** (shows only jobs that have any of the ticked statuses; it never changes a job — to change a status, click the job's CURRENT TASK STATUS cell), **Active / Not started / 🔧 In progress / Gone / All** (each with a count), click a header to sort, and **Export CSV** of exactly what you're looking at. In-progress rows have a green bar on the left.
- **Rows that stand out:** DNP (Do Not Proceed) rows are red, and jobs that are Gone are greyed.
- **Job numbers** are your own (e.g. 5798). New jobs take the next number automatically, and you can type a specific one.
- **On each job page:** the **Customer file** shows every column, grouped and editable.
- **Change history:** every change is recorded with who made it and when.

**Edit dropdown lists** is where the office manages the choices: task statuses (with colors and order), sales people, techs, estimate writers, assistants, scoped by, payment status, deductible amounts and 1st/2nd.

**Vendors** keeps insurance companies (they feed the Insurance dropdown), parts suppliers, body shops, detailers, towing and mechanics, with contact info. It starts with 18 common insurers.

## Documents & Send to adjuster

- **Documents on each job:** drag in estimates, supplements, check photos, invoices, directions to pay and letters, up to 30 MB each. Set the type of each file and add a note. Valets can also snap a document (a check or registration) from the valet app with **📄 Snap a document**.
- **✉️ Send to adjuster:**
  - It fills in the adjuster's email, a subject line with the claim #, customer and job #, and a message you can edit.
  - Tick any documents and signed condition reports (PDF) to attach.
  - Every send is logged on the job: who sent it, to whom, which files and when.
  - It uses the same email setup as the reminders (Resend or SendGrid).
- **New columns** for Adjuster, Adj Phone, Adj Email, RO # and Estimate $. They're in the Customers grid and the Customer file.
- **Adjuster filled in from the insurance estimate:** when an estimate lands in the Drive **ESTIMATES** folder (or an estimate is uploaded or read in Documents), the adjuster's name, phone and email on it fill the job's **blank** Adjuster / Adj Phone / Adj Email. Works with the insurer's CCC Estimate of Record ("Adjuster: LANE, JEFFERY, (808) 219-7656") and with other shops' printouts that have an "Adjuster:" line with "Phone:" under it. What the office typed in is never replaced, and a different adjuster than the one already on the job is left alone. Scanned estimates (no text in the PDF) can't be read. Each fill shows in the job's history as "Google Drive (adjuster from estimate)".

## Paperwork

- **Deleting a read:** every read in the log has a **Delete** button (the file and the job's estimate stay as they are). Deleting a file also deletes its reads, so a file that's gone can't leave a problem on the job.
- **📋 Paperwork card on each job** (office and admins): a checklist of what the job needs — ✓ on file, ✗ missing — and **What the app read**: every PDF the app has read, with what kind of printout it is, the lines and total it found, what it did with it (became the job's estimate, merged in as a supplement, the same as the estimate already on file, or not used and why) and any problem in plain words: a scan with no text, estimate lines that couldn't be read (another estimating program), totals that don't add up, a VIN that doesn't match the job.
- **Paperwork page** (menu → Paperwork): every open job and what it's missing, with a count per item (click one to see just those jobs), and what the app read across all jobs (tick *Only reads with a problem*).
- **What a job needs** (bottom of the Paperwork page, admins): each document type is *Needed to start* (checked on every open job), *Needed to close* (checked once the car has gone back — a GONE date, or the job is returned or completed) or *Not needed*. Besides the Documents types there are three the app works out: **Insurance estimate** (an Estimate or Supplement on Documents), **Estimate read by the app** (its lines are on the job, so the price-chart and count-sheet checks work) and **Dent count sheet**. Starts with: authorization / direction to pay, insurance estimate, estimate read, count sheet and repair agreement to start; check / payment to close.

## CCC ONE estimate import

- **🧾 Import CCC estimate** is on the Customers page, on each job's Documents card, and in Settings.
- **The file:** it reads a CCC estimate in the industry-standard **BMS (XML)** format, the format CCC uses for sharing estimates with other software.
- **Matching:** it looks for an existing job with the same **claim #, VIN or RO #**, ignoring dashes and spaces, and shows a side-by-side preview before anything changes.
- **What it fills in:** owner name, phone, email and address; vehicle, VIN and plate; insurer, policy #, claim #, deductible and date of loss; the adjuster's contact details; RO #; and the estimate total.
- **VIN:** a VIN on the estimate fills in a job that doesn't have one (and its year / make / model are decoded). If the job already has a **different** VIN, the preview shows a red **⚠ VIN doesn't match** warning before importing; after importing, the mismatch is kept in the job's history and a red warning stays on the job page until the VINs match (usually the estimate went to the wrong job, or the VIN was mistyped at pickup). The job's VIN is only replaced if you tick "Replace values that are different".
- **Existing values:** empty fields are filled in. Estimate $ and RO # always update to the newest estimate. Other values are only replaced if you tick the box.
- **The XML file itself** is saved to the job's Documents, and new insurers are added to Vendors.

**CCC PDFs (until CCC approves the XML export / Secure Share).** The same button also takes the **PDF printouts** from CCC ONE — the shop's **Preliminary Estimate**, **Estimate**, **Final Bill** and **Supplement**, and an insurer's **Estimate of Record** (e.g. GEICO's). The PDF is read for the same customer, vehicle, claim and insurer details and for every estimate line (operation, description, part #, quantity, price, labor and paint hours, the dent-count note under each PDR line), and the labor rates and totals at the bottom.
- **It checks its own reading:** the line prices are added up and compared with the printed **SUBTOTALS**, labor and paint hours with their totals, the PDR lines with the **PDR** total, each labor category with hours × rate, the categories with the subtotal, subtotal + tax with the grand total, and grand total − deductible with what insurance pays. The preview says "all printed totals add up ✓" or shows exactly which didn't.
- **Which printout:** the **Preliminary Estimate** (or the insurer's Estimate of Record) is best for the price-chart check. The shop's own **Estimate** and **Final Bill** print PDR lines **before** the add-ons (+25% / +35% show only as one "Miscellaneous" markup), so panels with add-ons would look under the chart — the job page says so when that's the estimate on file.
- **On the job's Documents:** a CCC PDF dropped onto Documents (or uploaded with type Estimate / Supplement) is read right away; any PDF has a **📖 Read** / **Re-read** button (office and admins). The line under the file name shows what was read: the kind of printout, lines, total, and whether the totals added up.
- **CCC Self-Audit report:** read from Documents too. Its **Rate changes** section (your CCC profile rate vs. the rate on the estimate) is checked: if the estimate's body or paint labor rate is below your profile, the job page shows a red **⚠ CCC Self-Audit: labor rate below your profile** with the hours × the difference in dollars.
- **PDR worksheet:** the "Number of Dents by Coin Size" table is read and shown on the file's line.
- **Repair order:** the lines go to the repair order and the price-chart check exactly as from XML. Reading the same estimate again (e.g. the Preliminary Estimate after the Estimate) replaces the earlier read until the repair order is opened; after that, a new version merges in like a supplement.
- **Mitchell estimates** (Progressive, Mercury and other insurers that write in Mitchell Cloud Estimating) are read the same way: every line with its operation, labor and refinish hours, parts, and each PDR panel with the dent count under it ("24 Quarter Size Dent(s), Larger Dent @$200.00" — the larger-dent dollars become the panel's oversize), the labor rates, gross total, deductible and net total, plus the claim, owner, adjuster, vehicle, VIN and license. The printed totals are re-added (PDR lines vs. the Body Labor sublet, body and refinish hours, labor + parts + costs = gross, gross − deductible = net) and any that don't add up are flagged. Mitchell's "Luggage Lid" is the deck lid.
- **Scanned estimates (OCR):** a PDF that's a scan (no text in it) is sent to the **OCR service** (OCRmyPDF + Tesseract, in `ocr-service/`), which adds the text, and then it's read like any other. Common scan misreads are cleaned up (0/O and 1/l in numbers, dropped decimal points, "Rep!" → Repl, the # and * markers). **Safety rule:** a scan is only put on the job if **every printed total adds up**; if any don't, the read is logged ("read from a scan, N totals don't add up — not used") and the job's estimate isn't touched, so a misread number can't get onto a job. A clean PDF printed from CCC ONE is still best.
  - **Setup:** deploy `ocr-service/` as its own Railway service named `ocr` (Dockerfile build, no public domain), then set the app's `OCR_URL` to `http://ocr.railway.internal:8080`. Optional: set the same long random `OCR_TOKEN` on both. Without `OCR_URL`, scans are logged as unreadable.
  - **Can't be read:** photos of paper or very blurry scans, where the totals won't add up.

**Automatic import through CCC Secure Share (once CCC approves).** Secure Share is CCC's approved channel for sending estimates to outside software. The business has to request it, and CCC sets it up. The console is ready to receive at `https://<your-app>/api/integrations/ccc`.
- Set `CCC_WEBHOOK_TOKEN` in Railway to a long random value, and give it to CCC as the `?token=` query value or the `X-DentCenter-Token` header.
- Each estimate that arrives updates the matching job, or creates a new one. Everything is logged under **Settings → Connections**.
- CCC gives approved developers the exact delivery details. Expect a small adjustment once CCC provides them.

## Accounting (the company's books)

**Accounting** in the top menu (admins only). Double-entry books kept inside Dent Center, so the company doesn't need QuickBooks for bookkeeping. This is phase 1: the ledger, automatic entries, reports and backups. Invoices, bills and bank reconciliation come next.

- **Starting:** the first visit asks for the date the books start (usually January 1). A chart of accounts for a dent shop with a rental fleet is set up. Rename, add or turn off accounts under **Accounts**. An account with entries can't be deleted or change type, only be turned off.
- **Opening balances** (Setup): what the bank accounts, money owed, fleet cars, loans and so on held the day before the books start. Whatever doesn't add up goes to Opening balance equity for the CPA to tidy up.
- **Posted automatically** (cash basis, from the start date on), kept in step with the rest of the app:
  - Fleet expenses on a car's page → the matching *Fleet –* expense account, paid from Business checking.
  - Job costs & receipts (parts, sublet, glass, tow …) → the matching *Cost of jobs* account.
  - **RENTAL $ RECEIVED** on the Customers sheet → Rental income, on the RENTAL PAYMENT date (or the return date if that's blank).
  - A fleet car's purchase price and date → Rental fleet vehicles.
  - A car sold (Sales fleet) → the sale price in, the car's cost out, and the difference to Gain / loss on vehicle sales.
  - Fix an amount where it was entered and the books follow. Which account each kind of money goes to is set under **Setup → Where automatic entries go**.
- **Journal entries:** anything else, e.g. an insurance check for a repair (Debit 1000 Business checking, Credit 4000 Repair income – insurance), rent, wages or an owner draw. Debits must equal credits; the form fills in the balancing amount. Journal entries can be edited or deleted until their period is closed. Repair income will come from invoices in the next phase.
- **Accounts:** balances today; click an account for every entry in it with a running balance (an account register).
- **Reports:** Profit & loss (any dates, with quick picks), Balance sheet and Trial balance. Print them, or download the **general ledger (CSV)** for the CPA.
- **Closing the books** (Setup): once a month or year is checked against the bank, close it. Nothing on or before that date can be added, changed or deleted. If a receipt or rental payment from a closed period is changed elsewhere in Dent Center, the books aren't touched; it shows on the Overview under **Needs attention**. Reopen the period, or add a correcting entry and click **Handled**. Reopening asks to confirm.
- **Activity log** (Setup): every change to the books, who made it and when.
- **Backups:** a copy of the whole database is saved every day in `DATA_DIR/backups` (the last 14 days; `BACKUP_KEEP_DAYS` changes that). Those copies are on the same disk, so an admin should also use **Setup → Download a backup** now and then and keep it somewhere safe. The backup holds everything, including customer details. Stored SSNs inside it can only be read with the encryption key (see Social Security numbers).
- The app keeps the books; a CPA should still review the chart of accounts and do the tax returns. Payroll is best run through a payroll service, with the totals entered as a journal entry.

## QuickBooks Online

- **Connecting:** **Settings → Connections → Connect to QuickBooks** signs in with Intuit, you pick the company, and you come back connected. Admins can disconnect any time.
- **Creating invoices:** each job gets **+ Create invoice**.
  - **Bill to:** the insurance company or the customer.
  - **Lines:** Paintless Dent Repair, prefilled from the CCC estimate total, and Rental Car at days × daily rate, prefilled from Rental Days and the last rate used. You can add other lines.
  - **The memo** carries the claim #, owner, vehicle, VIN and date of loss.
- **Customers and items** are matched by name in QuickBooks, or created the first time.
- **Invoice numbers** default to the job number, then 5791-2 and so on. Each invoice links back to QuickBooks.
- **Security:** the QuickBooks sign-in tokens are stored encrypted, and renew automatically.
- **QuickBooks Online only.** QuickBooks Desktop uses a different system and isn't supported.

**One-time setup** (about 30 minutes, done by the business owner):
1. Create a free account at **developer.intuit.com** and click **Create an app**. Choose QuickBooks Online and the **Accounting** scope.
2. Under Keys & credentials (Development), add the redirect URI shown in **Settings → Connections**, e.g. `https://dentcenter-production.up.railway.app/api/qb/callback`.
3. **Test first:** put the Development Client ID and Secret in Railway as `QB_CLIENT_ID` and `QB_CLIENT_SECRET`, with `QB_ENVIRONMENT=sandbox`. Then connect to Intuit's free test company and make a test invoice.
4. **Go live:** fill in the app details and the **app assessment questionnaire** under Production. Intuit requires this even for a private, one-company app. Once approved, swap in the Production keys, set `QB_ENVIRONMENT=production`, add the same redirect URI under Production, and click Connect again.

**QuickBooks password (optional):** Settings → Connections → 🔒 QuickBooks password. When it's on, creating an invoice, connecting and disconnecting QuickBooks ask for this second password (separate from the login). Each person stays unlocked for 15 minutes; 10 wrong tries locks that person out for 15 minutes. Only an admin can change or remove it, and only with the current QuickBooks password. It's stored scrambled (scrypt), like login passwords.

## Techs (repair app)

Give each tech a login with the **Tech** role (Users → Add). Their name is added to the Customers sheet's **TECH** dropdown automatically. Techs use the phone app at `/driver`, same as valets, and see **only the cars where their name is in the TECH column** (first name works too, and a cell can list two techs like "Marc / Juan").

On each car a tech can:
- See the vehicle, plate, VIN, office notes, key dates and the **check-in photos** from the customer car pickup report (damage photos first).
- Tick the **Current task status** (as many as apply). It updates the office's Customers sheet right away and is kept in the change history as "(tech)".
- Tap **▶ Start working on this car** to start their labor timer, and **■ Stop** when they stop. The first start also fills in STARTED on the Customers sheet. See Repair orders & labor below.
- See the **repair order** lines under their section headings, with the dent count on each PDR line. **My lines** (the default when they have some) hides other techs' lines; **All lines** shows everything. Tap **▶ Work on this** to put the timer on one line, and **✓ Done** when it's finished. Techs see the work and the hours, not the dollar amounts.
- Send a **📦 Parts order** or **🛠 Body shop request**, the same forms the office uses.
- **Message the office** in the job chat.

Techs can't see customer phone numbers, addresses, email or insurance details, the fleet, or the office console.

**English / Español.** Every tech screen can be shown in Spanish. On the phone, tap ⋯ → **🌐 Español** (or **🌐 Español** under the log-in button before logging in); on a computer, click **🌐 Español** in the top menu. The choice is saved with that person's login, so it follows them to any phone or computer, and **🌐 English** switches back. It covers My repairs / My cars, the car page, the labor timer, repair order lines, task statuses, the dent count sheet, finish photos, the QC checklist, parts and body shop requests, and messages. Only the screens change: what's saved (task statuses, panel names, parts, QC items) stays in English, so the office sees exactly what it saw before. Task statuses, QC items and finish photo shots the office adds later show as typed until a translation is added to `public/i18n.js`; messages people type and error messages from the server stay in the language they were written in.

## Estimate for CCC ONE (EMS export)

Writes the estimate from a dent count sheet and hands it to CCC ONE as an **EMS** file, the CIECA format CCC imports from disk.

- **📤 Estimate for CCC** on a count sheet (office and admins) shows the estimate first, written the way the shop writes it in CCC: a section per panel (HOOD, FENDER, ROOF, TRUNK LID / LIFT GATE / TAILGATE …), one **PDR** line per counted panel priced from the PDR price chart with its add-ons (*Hood PDR 158 QTR (ALU) +25%*), an **Oversize  /  $50 per** line under the panel with all its OS / DOS dollars (in the PDR total), and the **R&I / Replace / Blend** lines for the items ticked. Customer, vehicle, VIN, claim, policy, insurer, deductible and DOL come from the job.
- **The dent count is in the description**, because EMS has no line-notes field (CCC's own EMS export drops "Note: PDR 16 quarter" too). `"count_in_desc": false` in `shop_info` leaves it out.
- **🖨 Print estimate** opens a one-page worksheet laid out like the shop's CCC estimates (Line · Oper · Description · Qty · Extended Price · Labor · Paint), with the customer, vehicle, VIN, claim and totals, and a blank box on each R&I / replace / blend line to write in CCC's hours — for keying the estimate into CCC by hand.
- **Warnings** list what CCC has to finish: MCE panels and counts over the chart (written at $0), R&I and replace lines without hours (CCC adds its database times when the lines are matched), part prices, a missing or short VIN, no claim #.
- **⬇ Download EMS file for CCC ONE** gives a zip of the EMS tables (`.env .ad1 .ad2 .veh .dbt .lin .ttl`). Unzip it into CCC's EMS import folder (desktop: *Configure → Machine Settings → File Import → CIECA/EMS Files*; the folder must already exist), then in the workfile *Estimate → Find EMS Estimate and Update*. **cccone.com** imports from the same kind of folder while the *CCC ONE Data Transfer* app runs on a Windows PC (*Settings → Data Connections → EMS and Workfile Copy*). Each export is logged in the job's history.
- **Matches CCC's own export:** the field layouts in `src/ems-layout.json` were read from a real CCC ONE EMS export (RO F300) with `node scripts/ems-inspect.js <folder or zip>`, and lines are coded as CCC codes them: PDR = part type PAO, operation OP0, price in MISC_AMT, untaxed, with the +25% as the markup fields; oversize = DB_PRICE per dent and MISC_AMT for all of them; R&I = OP2, replace = OP11, blend = OP15, sublet = OP16. The vehicle table uses CCC's dBase IV memo format (`.dbt`). Run the inspect script again on a newer export if CCC changes its format.
- **Shop details** (repair facility, estimator's company): The Dent Center, 2510 Dunlap Ave. Suite 100, as on the shop's CCC estimates. The `shop_info` setting (JSON: `name, phone, email, address, city, st, zip, tax_id, oversize_style, count_in_desc`) overrides any of it; `"oversize_style": "insurer"` writes GEICO's *OVERSIZE DENT PDR – panel* with a quantity instead.
- Code: `src/estimate-writer.js` (sheet → estimate), `src/ems.js` (estimate → EMS), `src/dbf.js`, `src/zip.js`. Tests: `npm test`.

## Dent count sheets

The shop's paper hail count sheet, on screen and saved with the job. Office staff open it from the job page (**Dent count sheets** card); techs open it from the car in their phone app or on the desktop.

- **The heading fills itself in** from the job: today's date, claim #, customer, carrier, estimator (the job's ESTIMATE WRITTEN BY, otherwise the person counting), email, phone, year, make, model, color, VIN and plate. Trim, production date and mileage are typed in. Anything can be corrected on the sheet; a VIN, plate, color, year, make or model the job is missing is saved to the job too.
- **Techs** see only the vehicle part of the heading (no claim #, carrier, customer phone or email), the same as the rest of the tech app.
- **Each panel** (fenders, doors, quarters, hood, windshield, roof, rails, cab corners, deck lid / lift gate / tail gate) has **Qty**, **Size** (nickel, dime, quarter, half, oversize), **OS** (oversized dents: bigger than a half dollar) and **DOS** (double oversized: bigger than two half dollars), the **ALU / DBL / 25% / BLEND / P2P / OSR** boxes from the paper, its **R&I / R&R** items (tap to cycle — / R&I / R&R; the fuel door also has PDR), and **U.P.D.** (unrelated prior damage). The roof has Sunroof Y/N and the windshield Rock chip Y/N.
- It **saves by itself** as you go. The top shows the total dents, panels and oversize. **✓ Finished counting** marks it done (shown on the job with who and when); it can be reopened.
- **More than one sheet per job:** **＋ Recount (copy the last one)** starts a new sheet from the last count, e.g. for a supplement. Sheets can be renamed and deleted.
- **Replace cost** (office and admins only): each panel has a **Replace $** box for what a new panel would cost — part + labor + paint. When the panel's PDR price (dents + OS) is at or over it, the panel turns red with how much over; within 15% it turns amber. The top of the sheet and the job's sheet list count the panels over. Under the box, **Use $…** buttons suggest a number from, in order: a Replace line for that panel on this job's CCC estimate; past jobs on the same make and model (±3 years) that had the panel replaced; and the **Replace prices** list. Techs don't see replace costs, and their saves keep the office's.
- **Replace prices** (Settings → PDR price chart, at the bottom): import a CSV from a parts catalog or the shop's own parts history. Columns, in any order: Make, Model, Year (or Year from / Year to), Part or Description, Part #, Part price, Labor, Paint, Total. Blank make and model = any car. No Total = part + labor + paint; a part price with no labor or paint is marked *part only*. There's a template to download.
- **Paper count sheets:** **⬆ Upload paper sheet** (on the same card) takes a photo or PDF of a sheet that was counted on paper and makes a new sheet called *Paper count* with the paper shown above the form, so the counts can be typed in while looking at it. When OmniRoute (`OMNI_API_KEY`) is set up, a photo (not a PDF) is read by AI first (`OMNI_VISION_MODEL`, default `auto/vision:free`; OpenAI `gpt-4o` only if OmniRoute isn't set up; `COUNT_SHEET_MODEL` overrides either) and the counts, sizes, boxes, items and vehicle details it can read are filled in, with a note to check every panel against the paper. An existing sheet can get a paper copy with **📄 Attach paper sheet** (this doesn't change its counts). Sheets with a paper copy show a 📄 paper tag in the list. Photos are shrunk to about 2400 px before uploading.
- **Against the CCC estimate:** once the estimate is imported, every counted panel is checked against the estimate's PDR lines and their dent-count notes ("PDR 42 quarter", "16-30Q"): **Matches**, **Counted more**, **Counted fewer**, **Not on the estimate** or **On the estimate, not counted**. This shows on the job page and under the sheet, so missed panels and supplement money stand out.
- **🖨 Print** (office console) prints the sheet laid out like the paper form.
- **How to size dents** (under the heading) repeats the chart's sizing rules: the coin must cover the dent's halo, and a panel takes the size most of its dents fall into, leaning larger.
- **Chart R&I:** once a panel has dents, a dashed **＋ Chart R&I** button offers the R&I items the price chart lists for that panel (hood → hood & insulator, roof → headliner, sunroof frame, luggage rack, doors → door trim …). One tap marks them R&I.

### PDR price chart

**Settings → 💲 PDR price chart** holds the shop's hail price chart (Dent Wizard Hail Price Chart V1.03.26.20). Office staff can view it; admins can change any price or rule, or put the original back. A blank cell means **MCE** (most cost effective): no set price, priced by hand.

- **On the count sheet** (office and admins only — techs see counts, never dollars), each panel shows its chart price as you count: the cell for its dent count range (very light 1–5 … roof extreme max 301–400) and size (dime, nickel, quarter, half), plus add-ons, plus **$50 per OS** and **$100 per DOS** dent. The sheet's total is at the top. An oversize panel size, a count over the chart, or an MCE cell shows as **price by hand**.
- **Add-ons:** ALU (aluminum / HSS), DBL (double panel — not on roof rails or upper door frames) and OSR (extended roof) are add-ons: one adds 25%, two or more add 35% at most (25% + 10%). The paper's **25%** box sits beside them as their label, so ticking it with ALU doesn't add a second 25%; ticked alone it counts as one add-on (glue pull, extended panel). BLEND and P2P don't change the PDR price.
- **Which chart row:** fenders → Fender, doors → Door, quarters → Quarter, hood, roof, rails → Roof rail, deck lid / lift gate / tail gate → Deck lid, cab corners → Cowl, other.
- **CCC estimate vs. the price chart** (job page, Dent count sheets card — office and admins): as soon as a CCC estimate is imported, with or without a count sheet, every PDR panel on the estimate is priced from the chart using the line's own dent count and size, with the chart's add-ons read from the estimate: **(ALU)** / **(HSS)** = aluminum / high-strength steel, "double panel" in the note (not on roof rails), and **extended panels** such as pick-up bedsides — one add-on 25%, two or more 35%. A "+25%" with none of those (e.g. glue pull) counts as one. Panels priced under the chart are flagged with how much, and the total is shown. Insurer estimates that write roof-rail PDR or "Oversized Dents" as **Sublet** lines (Allstate does) are still read as PDR.
- **Checking the CCC estimate:** the comparison under each sheet (and on the job page) also prices the **estimate's own** dent count, size and "+25%" from the chart. A panel the estimate priced below the chart is flagged with how much — even when the counts match — and the total under the chart is shown at the top, along with this sheet's chart total and the estimate's PDR total.

## Repair orders & labor

**Repair order** card on each job page (office and admins). It lists the work on the car, line by line.

- **From the CCC estimate:** importing a CCC estimate (🧾 Import CCC estimate) now also reads its line items: PDR, R&I / body labor, refinish, frame, mechanical and diagnostic, parts, sublet and other charges, with hours, labor $ (worked out from the shop's labor rate in the file when only hours are given), part numbers and prices.
  - **PDR lines** are recognized by the PDR operation (CCC puts "PDR" in the operation column; the description is just the panel, e.g. "Hood (ALU) +25%"). Their dollar amount counts as PDR, not parts.
  - **Dent counts** from the line notes ("PDR 42 quarter", "16-30Q 25% for Glue Pull") show under each line (📏) on the repair order, the work order and the tech's screens.
  - **Section headings** ("HOOD", "FRONT DOOR") show as dividers; **admin lines** ("Direction to Pay", "Send supplements to…") and **adjustments** ("Deduct for Overlap") are shown but aren't work, so they don't count as lines to do or get a tech.
  - **CCC's bottom line** is kept with each version: grand total, deductible, customer pay and insurance pay show at the top of the repair order. Click **Create repair order from Estimate**. Estimates imported before this feature are read again from the saved XML on the job's Documents.
- **Without a CCC file:** **Start a blank repair order** and use **＋ Add line**.
- **Give all … lines to:** one click gives every open PDR line to the PDR tech, or every R&I / labor line (or parts and sublet line) to another tech.
- **Each line** gets a **tech**, a **status** (To do, In progress, Done, Not doing) and, for parts, a **part status** (Needed, Ordered, Received, Installed, Returned). Tick lines and use the bar above the table to give several to one tech. Giving a line to a tech adds them to the job's TECH column, so they see the car in their app.
- **Supplements:** importing a supplement for the same job merges it in. New lines are added, changed lines are updated (tech and status stay) and lines no longer on the estimate are crossed out as "removed by Supplement N". Every change is kept under **History**.
- Lines from the estimate follow CCC and can't be edited here (change them with a supplement). Lines added by hand can be edited or deleted with ⋯. Notes for the tech can go on any line.
- **🖨 Work order:** a printable sheet for the techs with the work, hours, part numbers and who's doing what, with no dollar amounts.

**Labor time:**
- Techs start and stop a timer from the phone app, on the whole car or on one line. One timer per tech: starting another car stops the first. A timer still running after 12 hours is flagged.
- The Repair order card lists every time entry. The office can **Stop** a running timer, **Fix** an entry or **＋ Add time a tech forgot to clock**. A reason is required, and every change is kept.
- Labor time is separate from the GPS **Time clock** (which is for valets and office staff and drives the payroll timesheet).

**Labor** in the top menu (admins only):
- **Working right now:** who's clocked on which car.
- **Tech report** for any dates: hours clocked, estimate hours finished, efficiency, labor $ finished, lines and jobs, and what each tech earned. **CSV for payroll** downloads it.
- **Pay plans:** set how each tech is paid. **Hourly** pays $ per clocked hour. **Flat rate** pays $ per estimate hour on the lines they finished. **PDR commission** pays a % of the PDR $ on the lines they finished (the usual plan for PDR techs). **Commission** pays a % of all labor $ (PDR plus R&I) on the lines they finished. A line shared by two techs is split between them. PDR lines usually have dollars but no hours, so they count toward commission, not flat rate.
- Each job's Repair order card also shows its **labor cost** under the techs' pay plans (admins only).

## Google Sheet (two-way sync)

While everyone is getting used to the app, the company's Google Sheet and Dent Center can stay in step. Set it up under **Settings → Connections → Google Sheet**; the steps are listed there. In short: paste `gsheet/DentCenterSync.gs` into the sheet's Apps Script, run **Dent Center → 1. Set up the link…** with the sync secret, deploy the script as a web app, paste its URL into Settings, then run **Dent Center → 2. Sync everything now** once.

- **Job tabs** (any tab whose A1 says JOB NUMBER, like `NOV 26`): editing cells in a row updates that job on the Customers page, matched by JOB NUMBER. Typing a new row with a job number and a name creates the job. Changes made in Dent Center go back into the same row. New jobs land on the month's tab (from Date In); a tab like `DEC 26` is created with the same headers if it doesn't exist.
- **RENTAL tabs**: rows 1–4 of each car column (`#unit year color make model`, tag, VIN, toll tag) stay in step with the Fleet. A new car in either place is added to the other. When a rental drop-off or return report is signed, that day's block for the car is filled in (DATE OUT / FUEL OUT / MILEAGE / CUSTOMER / JOB #, or DATE IN / FUEL IN).
- **Car locations (Arizona / Dallas)**: the fill color of each car's top cell on the latest RENTAL tab says where it is. **Black = Dallas; white or any other color = Arizona.** The Fleet page shows a Location column, an Arizona/Dallas count, and 🌵 Arizona / 🤠 Dallas buttons to filter the list; the car's page shows it too. To move a car, change its top cell's color in the sheet: Dent Center picks it up within about 10 minutes (often right away). **Dent Center → Update car locations now** in the sheet sends them all at once. Locations are set only from the sheet, not in Dent Center. (Needs the sheet script from this version or later: version 3.)
- **Car stage colors (today's block on the RENTAL tab, Arizona cars):** the fill of a car's cells in today's day block (the rows under DATE OUT / DATE IN) is its stage: **green** = Detailed (ready), **pink** (magenta) = Reserved, **red** = At Customer, **blue** = Shop Use (an employee is driving it), **orange** = Dirty, **yellow** = Out of Service. Recoloring a car's cells for today sets its stage in Dent Center (checked every 5 minutes and when Google reports a format change; any text in those cells becomes the stage note). Changing a stage in Dent Center — by hand, by a valet, or automatically from a job — recolors today's cells. Each morning the new day's block is filled in from the stages; past days are left as they were. Dallas cars (black header) and colors that aren't one of the five are left alone. **Sync everything** sends today's colors too (the sheet wins). Needs script version 6: until the sheet's script is updated, stages aren't sent to it. Sheet menu: **Dent Center → Send today's car colors now**.
- **Rental log ⇄ day blocks (RENTAL tab):** each car's page in Dent Center has a **Rental log** with one line per day — Date out, Fuel out, Date in, Fuel in, Mileage, Customer, Job # — the same boxes as the car's day block on the RENTAL tab. Typing in a day block on the sheet updates the car's line right away, and saving a day on the car's page writes those boxes on the sheet within seconds (a box cleared on one side is cleared on the other). A signed rental drop-off fills Date out, Fuel out, Mileage, Customer and Job #; a signed return fills Date in and Fuel in (and Mileage if it's empty). A Mileage higher than the car's odometer moves the odometer up. Each day block has one DATE IN row (the date the car came back). Sheet menu **Dent Center → Send this month's rental log now** sends everything already typed on the latest RENTAL tab (the sheet wins). Needs script version 7.
- **Sync everything** lines both sides up once. Where the sheet has a value, the sheet wins (differences in capital letters or spacing only are ignored). Dent Center fills in what the sheet is missing, and anything that's only on one side is added to the other. Nothing is sent to the sheet before this first sync.
- **PARTS tab (parts orders):** a parts order sent from a job in Dent Center is added as a row. Typing in a row (most often **Parts ordered**, **Parts ETA**, **Dealership**) updates that order in Dent Center, and the Parts page shows them under each order's status (click them to edit there; that goes back to the sheet). An ETA with "RECEIVED" in it marks the order Received; filling in Parts ordered marks it Ordered. Marking an order Ordered in Dent Center fills Parts ordered with the date and your initials. A row typed on the sheet, or a Google Form response, becomes an order in Dent Center once its JOB# is a job there (the sheet shows a note when it isn't). Each row's Dent Center number goes in a **DC ID** column at the end of the tab — leave it alone. **Row colors** work like the office uses them: **yellow** = ordered, **green** = here (received), **blue** = glass. Recoloring a row on the sheet marks the order Ordered / Received / Glass in Dent Center (within a few seconds, or at the 10-minute check), and changing an order's status in Dent Center recolors its row (Received or Done → green, a glass order not here yet → blue, Ordered → yellow, Requested → no color). The Parts page shows the same colors, and **Glass order** is a checkbox under the ordered / ETA / dealer info.
- **PARTS CATALOG tab:** the parts catalog (Parts page → Parts catalog). Made by the script if the sheet doesn't have it. New parts read off receipts are added; editing a cell updates the catalog (changing the price or qty works out the line total); typing a new row with a **PART** adds a part, and a **JOB#** fills in the car. Deleting a part in Dent Center deletes its row here. Deleting a row on the sheet doesn't delete the part in Dent Center — delete it on the Parts page.
- Only changed cells are sent each way, so nobody's typing elsewhere gets overwritten. Every change from the sheet shows in the job's change history as "Google Sheet".
- **Deleting a job** in Dent Center deletes its row from every job tab in the sheet. If the sheet still has the older script, the delete waits (it shows under Settings → Connections → Google Sheet) and goes as soon as the script is updated; a "Sync everything" in the meantime won't bring the job back. Deleting a car does not remove its column from the RENTAL tabs (those hold the daily rental history).
- **A cell the sheet refuses** (usually a value that isn't one of that column's dropdown choices, like a task status that's only in Dent Center's list) is skipped and named under Settings → Connections → Google Sheet; every other change still goes through. Fix the value in Dent Center, or add it to the sheet's dropdown, and it's sent with the job's next change.
- **Updating the script** after a Dent Center update: copy the script again from Settings → Connections → Google Sheet, paste it over everything in the sheet's Apps Script, Save, then **Deploy → Manage deployments → ✏️ edit → Version: New version → Deploy**. The web app URL stays the same.
- Daily rental entries typed by hand on the RENTAL tabs stay in the sheet. If two people edit the same cell at the same moment, the last edit wins.
- Settings: `GSHEET_SECRET` and `GSHEET_URL` in Railway override the secret and URL saved in Settings (optional).

### Direct Sheets API (service account) and the DELIVERED tab

Dent Center can also read and write the sheet itself through the Google Sheets API, as a Google Cloud service account, so new sheet logic ships with a normal deploy instead of a re-pasted Apps Script (`src/gsheet-api.js`). The first thing using it:

- **GONE → DELIVERED** (`src/gsheet-delivered.js`): when a job gets a GONE date (in Dent Center or typed on the sheet), its row moves from **MASTER** to the bottom of **DELIVERED**, column by column by header name; clearing GONE moves it back. Only changes after it's switched on move rows. DELIVERED's cell A1 must say JOB NUMBER, and every MASTER column with something in it needs a column with the same header on DELIVERED, or nothing moves and the reason shows under **delivered.lastError** in `/api/integrations/gsheet/status`. A row is deleted from MASTER only after it's been written to DELIVERED and read back.
- **Rental log → RENTAL tab** (`src/gsheet-rental.js`, `GSHEET_RENTAL=1`): DATE OUT / DATE IN / FUEL / MILEAGE / CUSTOMER / JOB # from drop-offs, returns and the Fleet page's rental log go straight into the car's column in that day's block, on whichever tab has RENTAL in its name and a block for that date (e.g. RENTAL26). Fuel is written as text, so 1/2 stays 1/2. Anything that couldn't be placed (a car or a day that isn't on the sheet) shows under **rental.lastError** in `/api/integrations/gsheet/status`. While it's on, these lines don't go through the sheet's script.
- **Set up:** service account JSON key in `GOOGLE_SA_KEY`, the sheet's id in `GSHEET_ID`, the sheet shared with the service account's email as an Editor, then `GSHEET_MOVE_DELIVERED=1`. Tab names: `GSHEET_MASTER_TAB` (default MASTER), `GSHEET_DELIVERED_TAB` (default DELIVERED).

## Cars board (valet app)

Valets see every rental car's stage on their phone: **🚗 Cars board** on the valet app's home screen.

- Tabs: **🧽 Dirty**, **✨ Detailed** (ready), **📌 Reserved** (with the customer and job #), **🚙 At Customer** and **🔧 Out of Service**, each with a count. Search by unit, model, plate or customer.
- Each car shows plate, fuel, mileage, the last note, and who changed it and when.
- Tap a car to move it: **Cleaned — mark Detailed**, **Mark Dirty**, or **Out of Service…** (a note saying what's wrong is required). Every change is saved with the valet's name and shows on the office Fleet page.
- **Reserved** and **At Customer** are set automatically by jobs and signed reports. A valet can still move such a car to Dirty if that didn't happen in the app; it asks first.
- Valets can't change anything else about a car (VIN, registration, costs).

## Time clock (GPS)

Valets and office staff clock in and out, and each punch is stamped with the time and the phone's (or computer's) GPS location.

- **Valets:** the clock card is at the top of the valet app's home screen, with **🟢 Clock in**, **🍔 Start lunch** / **↩︎ End lunch** and **🔴 Clock out**. Lunch is optional; a day without it is just two punches.
- **Office staff:** the **⏱ Clock in** button is in the top menu of the console. It shows the running time while you're on the clock.
- The browser asks to use your location the first time; tap **Allow**. If location is off, the punch still saves but is flagged "No location".
- **Shop locations** (Time clock page → Shop locations): add the Phoenix and Dallas shops, with **Add where I am now** or by pasting coordinates from Google Maps. Punches farther than the set distance (500 ft by default) from every shop still count, but are flagged ⚑ for the office.
- **Time clock page** (admins, top menu): a weekly timesheet with hours per person per day, the weekly total and **overtime over 40 hours (Monday–Sunday)**. Click a person to see each punch; 📍 opens where it happened. Shows who is on the clock right now.
- **Fixing punches:** admins can **edit** a punch or **＋ Add a missed punch** (e.g. a forgotten clock-out). A reason is required, and every fix is kept in the **Change log** and marked ✎ on the timesheet. A clock-in with no clock-out after 16 hours counts as a missed clock-out.
- **Payroll:** **Download CSV for payroll** gives each shift (in, lunch, out, hours, flags and fixes) plus each person's weekly total, regular and overtime hours. It opens in Excel or Google Sheets.
- Times show in the time zone of the device that punched, so Dallas punches show Dallas time.

## Security cameras (UniFi Protect)

**Cameras** in the top menu (admins only) shows the Dallas shop's UniFi Protect cameras as live pictures, refreshed every 2, 5, 10 or 30 seconds (your choice is remembered on that computer).

- Each tile shows the camera name and a dot: green is online, grey is offline, orange means the last picture didn't load (the reason shows on the tile).
- Click a camera to see it bigger, at full resolution, refreshed every 2 seconds. **⬇ Save this picture** downloads the current frame.
- **⏸ Pause** stops refreshing. Refreshing also stops by itself when you leave the page or switch browser tabs.
- Times show in Dallas time (`UNIFI_TZ`).
- Recordings, playback and motion alerts are in the UniFi Protect app for now (**Open UniFi Protect ↗**).

The pictures go through the Dent Center server, which checks the login first. The browser never talks to UniFi, and the UniFi key never leaves the server. When several people watch at once, the server asks the recorder for each camera at most once every 1.5 seconds.

**Setup (once):**

1. Sign in at unifi.ui.com with the account that owns the shop's recorder. Go to **API** (Site Manager → API) and click **Create API Key**. Copy it; it's shown only once. It has full access to the recorder, so treat it like a password.
2. In Railway, set `UNIFI_API_KEY` to that key and `UNIFI_CONSOLE_ID` to the recorder's console ID. Redeploy.
3. Open **Cameras**. If it can't reach the recorder, the reason is shown at the top of the page.

This uses UniFi's cloud connector, so nothing has to be opened up on the shop's internet connection. If Dent Center ever runs on the shop's own network instead, set `UNIFI_HOST` (e.g. `https://192.168.1.1`) instead of `UNIFI_CONSOLE_ID`, with a key from the console's Settings → Control Plane → Integrations, and `UNIFI_ALLOW_SELF_SIGNED=1` if the recorder still has its factory certificate.

## Parts orders & body shop requests

Replaces the "ARIZONA PARTS FORM 2026" and "ARIZONA BODYSHOP 2026" Google Forms. On each job's page, **Parts & body shop → ＋ Parts order / ＋ Body shop request** opens the same questions (parts checklist, supplement parts, misc parts, prior damage, mouldings; or reason for body shop and whether photos are in CCC). Job #, tech, make/model and VIN fill in from the job. **Send** saves it to the job, posts it in the job chat, and emails it to the addresses under Settings → Parts & body shop forms. The **Parts** page lists every request with a status (Requested → Ordered → Received → Done) under **Orders & requests**.

**Parts arrived.** When office staff add a **Parts** receipt under a job's **Job costs & receipts** and the job has parts orders still Requested or Ordered, the form lists them under **Parts orders this receipt covers**. With one open order it's ticked already; with several, typing the vendor ticks the orders from that dealership. Saving changes the ticked orders to **Received** (the PARTS tab row turns green) and, with **Message the tech in the job chat that the parts arrived** left ticked, posts *📦 Parts arrived* in the job chat. The job's tech (and the tech named on the order) gets it live and as a phone notification. Leave an order unticked if only part of it came in.

### Parts orders emailed to the dealer (service@dentcenterphoenix.com)

A tech's parts order can go straight to the dealership instead of through the office (`src/dealer-orders.js`, `src/mailbox.js`, `src/mime.js`).

- **Dealers:** Jobs → **Vendors**. Add each dealership as a **Parts supplier** with its parts counter **Email** (several allowed, comma-separated), **Makes they get our parts orders for** (e.g. `Toyota, Scion`, `Chrysler, Dodge, Jeep, Ram` or `Mopar`, `Hyundai, Kia`) and **Our account #**.
- **Sending:** when a parts order is sent from a job, the car's make comes from the VIN (NHTSA decoder; falls back to the job's make). If the VIN's check digit is right and a dealer has that make, the order is emailed to the dealer from service@, the order goes to **Ordered** with the dealership filled in, and the job chat says where it went. Otherwise it's emailed to the office (Settings → **Send parts orders to**) with the reason, and the order shows **✉️ Send to dealer** on the job and the Parts page. Settings → **Parts orders to dealers** switches between straight-to-dealer, office-first (review) and off.
- **The email:** subject `Parts order · 2026 Honda HR-V LX · VIN … · F317 [DC-123]`; body has the vehicle, VIN, parts, moulding color, notes, our job # and account #. Supplement parts and prior damage stay in the shop. A copy is put in the mailbox's Sent folder.
- **Replies:** the server reads the service@ inbox every 2 minutes (IMAP, read-only: nothing is marked read or moved). A reply is matched to its order by the email thread or the `[DC-123]` in the subject; it shows under the order (**💬 New reply**), is posted in the job chat, and its attachments (invoices, quotes) are saved to the job's documents. Other mail in the inbox is left alone. To answer a dealer, reply from webmail and keep the `[DC-…]` in the subject.
- **Setup (Railway):** `MAILBOX_USER` = `service@dentcenterphoenix.com`, `MAILBOX_PASS` = its password. Defaults are Hostinger's servers (`SMTP_HOST` smtp.hostinger.com:465, `IMAP_HOST` imap.hostinger.com:993); `MAILBOX_NAME` sets the sender name (default "The Dent Center"). Settings → Parts orders to dealers has **Send test** and **Check for replies now**.

**✉️ Inbox (admin and office):** the service@ mailboxes in the console. The header shows **✉️ Inbox** with how many emails are unread; the Inbox page lists Phoenix and Oklahoma City mail (all, unread, linked to a job, or sent replies) with search.
- **Read:** opening an email marks it read here and in the mailbox (webmail shows it read too). **Show original formatting** shows the designed email in a locked-down frame, with no scripts and no outside pictures, so senders can't tell it was opened.
- **Reply:** from the mailbox the email came to, with the original quoted under it. The reply is saved in that mailbox's Sent folder and listed under the email.
- **Link to a job:** suggests the job when the sender is the job's customer, or when the subject or text has its job or claim number; or search by job #, name, phone or claim #. Ticking **Also save the attachments** copies them to the job's documents. Linked emails show in an **Emails** card on the job page.
- **New email:** a pop-up in every open console, plus a phone/computer notification for admin and office (the same notifications as job messages). The mailboxes are checked every minute. The first time a mailbox is connected, its last two weeks come in, and nothing from that first look is announced.
- The email itself stays at Hostinger; the console keeps a copy to show and search it. Setup: `MAILBOX_USER`/`MAILBOX_PASS` (above) for Phoenix; `MAILBOX_OKC_PASS` for Oklahoma City once that mailbox exists. Check it with `node --test test/mail-inbox.test.js` (it uses a stand-in mail server, `test/fake-mail-server.js`).

### Parts catalog

The **Parts** page → **Parts catalog** lists every part the shop has bought, read off the parts receipts on jobs. When a receipt (photo or PDF) is added under a job's **Job costs & receipts** with type **Parts**, it's read automatically (by the same AI service Ask Penny uses) and each part line goes into the catalog with the job #, the car's year / make / model and VIN, the part name, part #, qty, price, vendor, invoice # and date. Tax and shipping are left out.

- **🧾 Read parts receipts** reads the parts receipts that were added before this existed (or that weren't read yet). Receipts that couldn't be read are listed with **Try again**.
- **Edit** fixes a line the reader got wrong; **Delete** takes it out of the catalog (the receipt stays on the job). **＋ Add a part by hand** adds one without a receipt — enter the job # and the car fills in.
- **By vehicle** groups the catalog by make, then year and model: each part bought for that car, how many times, the last price, the low–high price and the jobs it went on. Click a part to see every purchase of it.
- Search by part, part #, car, vendor or job #, or pick a make and year.

## Receipts

- **Rental fleet:** when logging an expense on a car's page, attach a receipt (photo or PDF; several pages allowed). Expenses without one show **＋ receipt** to add it later. 🧾/📄 icons open the copy.
- **Customer jobs:** each job page has **Job costs & receipts** (parts, paint & supplies, sublet, glass, tow, detail, fuel, other) with a running total.
- **Valet app:** ⋯ → **Add a receipt** (also on the check-in screen). Pick a rental car (or scan its VIN) or one of your jobs, photograph the receipt, enter the amount. It lands in that car's expense history or that job's costs.
- **Receipts** page in the office: every receipt by month, fleet vs. jobs, with totals and a CSV download for the bookkeeper.
- Amounts are typed in; receipts aren't read automatically.

## Upload (file paperwork by job # or fleet #)

**Upload** in the top menu (office and admins) replaces the shared Drive folders. Pick what the paperwork is, type the number, and it's saved in the right place. The number is checked as you type and shows which job or car it matched.

- **Customer job (Job #):** saved to that job's **Documents**. Types match the old folders: Direction to pay, Estimates, Scope sheets, Repair agreements, Parts invoices, Parts credit, Payments / check copies, POP, Rental agreements and Rental POP. `F301`, `#F301` and `f301` all match job F301.
- **Rental car (Fleet #):**
  - **Fuel (or any other expense) receipt:** saved as an expense on the car with the amount, odometer and vendor, and the receipt attached. It shows on the car's page and under **Receipts**. **Receipts** also has a **＋ Upload a fleet receipt** button that opens this form.
  - **Paperwork (no amount):** title, registration, insurance card, bill of sale, repair / parts invoices. It's saved to the car's **Paperwork** section, which you can also upload to directly from the car's page.
  - `12`, `#12`, `012` and `DC 12` all match car DC 12.
- **Many files at once:** tick **Each file is named with its job number** (or fleet number), choose every file, e.g. `F301.pdf`, `F321.pdf`, and each one goes to its own job or car. Each file then shows ✓ with where it went, or ✗ with the reason.
- **Scan photos into one clean PDF:** ticked on its own for Rental bill, Rental agreement, Rental proof of payment and (fleet) Repair / parts invoice; it can be ticked for any other type. Photos are turned into a scanner-style PDF in the browser before upload: shadows and uneven light removed, paper made white, text darkened and lightly sharpened, in black and white. All photos chosen together become the pages of one PDF, in the order picked, named after the photo (`F301 rental.jpg` → `F301 rental.pdf`) or, for a camera name like `IMG_1234.jpg`, `F301 - Rental bill.pdf`. With **Each file is named with its job number** ticked, each photo becomes its own PDF. PDFs and other files chosen alongside are uploaded as they are. Each photo is checked for blur first; a blurry one stops the upload with a message to retake it (**Upload anyway** overrides). Papers already uploaded are not changed. Code: `public/scan.js`; the PDF library is the pdf-lib package, served to the browser at `/vendor/pdf-lib.js`.

## Google Drive folders (two-way files)

**Settings → Connections → Google Drive folders.** A small script in Google (set up once from that card) runs every 5 minutes and moves files both ways between Dent Center and the company Drive folder (ARIZONA DC 2026 FOLDER).

- **Drive → Dent Center:** a file added to one of the folders is filed under the job or fleet number in its name (`F301.pdf`, `F301 - scope.pdf`, `12.jpg`, `Circle K #12.jpg`) or in the name of a subfolder it's in (`JOBS/F301/…`). The folder says what it is:
  - **Job's Documents:** DIRECTION TO PAY, ESTIMATES, SCOPE SHEETS, REPAIR AGREEMENTS, PARTS INVOICES, PARTS CREDIT, PAYMENTS- CK COPIES, POP, RENTAL AGREEMENTS, RENTAL POP and JOBS.
  - **Car's Paperwork:** DC RENTAL CARS, RENTAL INVOICES & PARTS and FUEL RECEIPTS. Fuel receipts from Drive have no amount; enter the amount as an expense on the car if it should count in the costs.
  - Google Docs and Sheets come in as PDFs.
- **Dent Center → Drive:** documents, car paperwork, receipts (fleet, job and office) and signed condition reports are saved into the matching folder, named with the job or fleet number. The signed rental drop-off (the rental agreement) goes to RENTAL AGREEMENTS, and anything for a job without its own folder goes to `JOBS/<job #>`.
- **Files that don't match** a job or car yet are listed on the card with the reason, and tried again every run. Rename the file in Drive, or add the job, and it's filed.
- Every file is remembered, so nothing comes back the way it went. Edits and deletions aren't synced: deleting a file on one side leaves the other copy.
- OFFICE EXPENSES only gets files *from* Dent Center (office expenses need an amount and an account, so they're entered in Accounting).

## Office expenses (Accounting)

**Accounting → Office expenses** (admins) is for the costs that aren't for a car or a job: rent, utilities, phone & internet, software, advertising, office supplies and so on. This is what used to go in the OFFICE EXPENSES Drive folder.

- Enter the date and amount, pick what it was **for** (any expense account; Fleet accounts are left out because car costs go on the car), the vendor, what it was **paid from** (checking, credit card…), a note, and attach the receipt (photo or PDF). Add more files later with **＋ attach**.
- Each one is posted to the books automatically: **Dr** the expense account, **Cr** the paid-from account. It shows in the Journal as *Office expense*, and in the P&L.
- The page shows the month's total by category. Pick another month, or **All dates**.
- Expenses dated in a closed period can't be added or deleted (🔒). Expenses before the books' start date go in Opening balances.
- Office-expense receipts can only be opened by admins.

## Walk-ins and new fleet cars (valet app)

**＋ Walk-in / check a car in** at the top of the valet app (valets and office staff):

- **Customer dropped off their car:** scan the VIN or search by name, phone, plate or job #. Pick their job (it's reassigned to you) or create a new one (next job number, car filled in from the VIN), then go straight into the customer car condition report.
- **Customer brought a rental back:** scan the rental's VIN (or pick it from the list of rentals that are out) and go straight into the rental return report. If the customer's own car is still being repaired, the job stays open.
- **New fleet cars from a truck:** scan each VIN, confirm the suggested unit number, type the unit number (unit numbers can't repeat — R-08, R08 and r 08 count as the same), then odometer, fuel level, color, tag (registration) expiration and the next oil service miles from the windshield sticker (drives the oil reminder until the next oil change is logged). The car is added to the fleet as Dirty with a note for the office to add purchase price, registration and insurance. Already-registered VINs are caught.

## VIN scanner

- **Valet app → job:** **📷 Scan the customer car's VIN** reads the barcode on the driver door jamb sticker or the bottom of the windshield. A new VIN is saved to the job and the year, make, model and trim fill in. If the job already has a VIN, it checks the car is the right one and warns if it isn't. A second button checks the **rental car** VIN against the fleet before handing over the keys.
- **Office:** the VIN boxes on the job form, Schedule pickup form and fleet car form have a **📷 Scan** button, and typing a VIN fills in year, make and model. Entering a VIN on the Customers sheet or from a CCC import fills in any blank year/make/model/vehicle too.
- VINs are looked up with the free NHTSA vPIC decoder (no account). Results are cached. The check digit is verified so a misread or mistyped VIN is flagged.
- Android Chrome uses the phone's built-in barcode reader. iPhone uses the ZXing library (installed automatically from `@zxing/library` when Railway builds; falls back to loading it from unpkg.com). Every scan screen has a **Type it in** option.

## Sales fleet

**Sales** in the top menu. Rental cars that are being sold.

- Open a car in the Fleet and click **Move to sales fleet** (enter an asking price now or later). The car leaves the rental fleet: no more oil/registration/insurance reminders and it no longer shows up when assigning rentals. Its maintenance history stays with it. A car that's still the rental on an open job can't be moved until it's taken off that job.
- Each car gets a sales page: photos (upload several at once, pick the main photo), asking price, mileage, title, condition, description for buyers, features and internal notes.
- **The numbers:** what you paid + maintenance and repairs − rental income from insurance = net cost; profit = sale price − net cost.
- **List on website (one click):** on the car's sales page, **🌐 List on website** puts it on the **Fleet Sales** page of the public website with its photos (main photo first), asking price, mileage, color, title, condition, VIN, features and description. It needs an asking price and at least one photo. Edits you save show up on the website right away. **Take off website** removes it. Cars marked **Sold** (or moved back to the rental fleet) come off automatically; **Sale pending** cars stay up with a *Sale pending* tag. Costs, plate, unit number and internal notes are never shown. Listed cars have a **🌐 Online** tag on the Sales fleet page.

## Public website (dentcenterphoenix.com)

The same server also runs the company website. Pages are plain files in `public/site/` (`src/website.js` serves them):

- **Home** (`/`), **Insurance** (`/insurance`), **Fleet Sales** (`/fleet-sales`, one car: `/fleet-sales?car=<id>`) and **Staff login** (`/staff`).
- **Two cities, one set of pages:** dentcenterphoenix.com and dentcenterokc.com show the same pages with each city's name, phone and address filled in (`{{phone}}`, `<!--if okc-->…<!--endif-->` in `public/site/`; the shared header, footer and hiring band are in `src/website.js`). The Phoenix search pages (`public/site/pages/`) only show on the Phoenix site. Preview OKC at `/site/?city=okc`.
- **🌩️ Storm radar** on the home page: live NWS radar over the city, or any date since 2012 replayed frame by frame (`public/site/radar.js`, `/api/public/radar`).
- On the website's own domain (`SITE_HOSTS`) these are at the top level. On any other address (like the Railway one) they're under **`/site/`** — e.g. `/site/fleet-sales` — so you can preview them without the domain.
- **Staff login** explains where each role's login takes them and links to the console (`CONSOLE_URL`): Techs, Office and Admins → the console; Valets → `/driver`; Reps → `/canvass`.
- To put it on the domain: in Railway, add `dentcenterphoenix.com` and `www.dentcenterphoenix.com` as custom domains on this service, then create the DNS records Railway shows at the domain registrar.
- **Blog** (`/blog`, each post at `/blog/<name>`): one Markdown file per post in `public/site/blog/`. To add a post, copy one of the files, rename it (lowercase words with dashes — that becomes the address) and change the top lines (`title`, `description`, `date`, `tag`, optional `pinned: yes` to show it first). A post dated in the future stays hidden until that day. Body text supports `##` headings, `-` and `1.` lists, `>` quotes, `**bold**`, `*italic*` and `[links](url)`.
- **Search pages** (`/hail-damage-repair-phoenix`, `/paintless-dent-repair-phoenix`, `/door-ding-repair-phoenix`, `/areas-we-serve`): one Markdown file each in `public/site/pages/`. Top lines: `title` (the heading), `seo_title` (what Google shows), `description`, `eyebrow`, `lead`, `nav` (link label) and `order`. A new file there becomes a new page at `/<file name>` and is added to the sitemap.
- **For Google:** `/sitemap.xml` (every page, post and listed car, built live), `/robots.txt`, a canonical address and share preview on every page, and business details (address, phone, area served) as structured data. The Railway address and `/site/` previews are marked *noindex* so Google only indexes dentcenterphoenix.com. `SITE_URL` (default `https://dentcenterphoenix.com`) sets the address used in all of these.
- **Website visitors** (admin only: **Users → 🌐 Website visitors**, `#/visitors`): visitors and page views for today, 7 days, 30 days and 12 months; the **last 30 visitors** with their IP address, every page they opened and how long each was on screen, where they came from (Google, Facebook… or typed in) and their device; the top pages and sources for the last 30 days. `public/site/site.js` reports a page once it has been on screen for 1 second, every 15 seconds while it stays on screen, and when the visitor leaves (`POST /api/public/visit`, no cookies). **Bots aren't counted:** anything that doesn't run JavaScript, automated browsers (`navigator.webdriver`), and any browser whose name looks like a crawler, monitor, link preview or script (Googlebot, Bing, Ahrefs, Semrush, GPTBot, uptime checkers, curl…) is ignored (`src/visitors.js`). Add the office's IP address under **Don't count these IP addresses** so staff browsing stays out. The `/site/` previews are never counted, and visits older than 12 months are deleted. Because IP addresses are personal data, the website's privacy notice should say they're collected.
- Public data comes from `GET /api/public/fleet-sales` and `/api/public/fleet-sales/:id` (no login). Photos are served through `/api/public/fleet-sales/photos/:id`, only while the car is listed — the storage bucket stays private.

## Rental income (paid by insurance)

Customers aren't charged for the rental; the insurance company pays. Each job has rental columns on the Customers sheet: **DAYS BILLED** (blank = counted from the signed drop-off to the return), **RENTAL RATE/DAY** (blank = the standard rate under Settings → Rental billing), **RENTAL $ BILLED** (days × rate, automatic) and **RENTAL $ RECEIVED** (what insurance actually paid). Each car's page shows every rental it went out on, billed vs. received, and its net cost after income. The rental drop-off report records which car went out, so income stays with the right car even if a job's rental is changed later.

The **Consider getting rid of** warning on the Fleet page also uses this income: a car is flagged when it cost more in the last 12 months than insurance paid for its rentals, and the repair-limit warning is skipped for a car whose rental income is at least double its repairs.
- Status: **For sale → Sale pending → Sold** (sale price, date, buyer). "Sale fell through" puts it back up for sale. **Move back to rental fleet** returns it as Dirty.
- **Website listing** (one click to post on a Dent Center used car page) is the next step; the button is there but not turned on yet.

## Pickup calendar

**Calendar** in the top menu. Sales people schedule customer-car pickups for the valets here.

- **＋ Schedule pickup** opens the appointment form: job number, pickup date, time window, valet, customer first and last name, phone, email, pickup address, vehicle, plate, insurance, claim #, sales person, rental car and notes for the valet. You can also click an empty spot on the calendar to start a pickup on that day and window.
- **Job number:** filled in automatically with the next number after the highest one on the Customers sheet (e.g. 5798 → 5799). It can be changed. If two people schedule at the same moment, each still gets its own number when they save.
- **Time windows** are 1-hour slots from 8 AM to 6 PM (8–9, 9–10 … 5–6). They come from the "Pickup time windows" list under *Customers → Edit dropdown lists*, so the office can change them.
- Saving creates the job. It shows on the calendar, on the Customers sheet (PICKUP DATE and PICKUP WINDOW columns), on the job page, and in the valet's app.
- **Day, Week and Month views.** Pickups are colored by valet. Pickups with no valet have stripes and a warning. Filter by valet.
- The form shows how many pickups each valet already has that day and warns about double-booking the same window.
- Click a pickup to see the details. From there: **Edit / reschedule**, **Open job**, **Job chat**, or **Cancel pickup** (the job is kept and marked Canceled).

## Phone notifications (valet app closed)

Valets get a pop-up on their phone, even when the app is closed, when:

- a pickup is assigned to them (customer, date, window, address)
- a pickup is moved, canceled or reassigned
- someone sends them a message
- a pickup window is about to start (60 minutes before by default; change or turn off under Settings → Valet phone notifications)

Tapping the notification opens that job or chat.

**One-time setup on each phone:**

- **Android:** open `/driver` in Chrome, log in, and tap **Turn on notifications** → Allow.
- **iPhone (iOS 16.4 or newer):** open `/driver` in Safari, tap Share → **Add to Home Screen**, open Dent Center from the new icon, log in, and tap **Turn on notifications** → Allow. Apple only allows notifications from the Home Screen app, not from a Safari tab.

The ⋯ menu → Notifications lets a valet send a test or turn notifications off. Logging out turns them off for that phone. Office staff can turn on message notifications for their own computer under their name (top right) → My account.

This uses the standard Web Push system (Apple, Google, Mozilla), so there is nothing to sign up for and no cost. The server creates its keys on first start and stores them in the database.

## Rental agreement (digital version of the paper form)

The **Rental drop-off** report now includes The Dent Center Rental Agreement, with the wording taken from the paper form. In the valet app, it runs in four steps:

1. **Walk-around:** the 8 photos, odometer and fuel. Then **tap the car diagram** where there's damage and take a close-up. The app guesses the panel from where you tapped (e.g. "Driver rear door").
2. **Agreement form:**
   - Renter name, phone, address and insurance **fill in from the customer's job** (the valet checks them with the renter), plus Social Security #
   - Driver's license # / state / expiration and date of birth
   - The date and time the car is due back
   - **Under 21 is blocked**, and so is an expired license.
3. **Coverage choices & fuel:** the renter writes their **initials** once, then taps Accept or Decline for **CDW, PAI, PEC and SLI**. **PAI, PEC and SLI start out Declined**; the renter can change them. Their initials are applied to each choice, with the time it was made. Below that, a **fuel gauge** shows the fuel level going out (from the walk-around), with the **fuel return policy**: return it with the same fuel or pay for the fuel at the current local price plus a refueling service fee. The renter taps **Initial: I agree**. The fee amount is set under **Settings → Rental billing → Refueling service fee** (blank = no amount stated). The exact wording they initialed is saved with the agreement.
4. **Signatures:** the renter signs the agreement, then signs again for the **insurance billing approval**, and the valet signs last.

**The PDF** is a **single page**: renter, vehicle, dates, the fuel gauge with the initialed fuel policy, terms, coverage choices, and the two renter signatures side by side. Prior damage is shown in the condition report's photos, which follow on the next pages. It's saved to the job and emailed to the customer. No additional driver, rates/charges or odometer boxes (mileage is on the condition report).

**The rental return** report shows the drop-off damage marks in **grey** and new damage in **red**. The office then sees odometer in and miles driven on the job.

**On the job page (office)**, the Rental Agreement panel shows:
- the renter, license and insurance
- the coverage choices
- out and in times, odometer and fuel
- the date and time due in, with an **Extend rental** form that keeps a history of every extension

### Social Security numbers

- They're encrypted (AES-256-GCM) before being saved. They never appear in logs, exports, emails or the PDF, which shows `***-**-1234`.
- The console shows only the last 4 digits. **Admins** can click **Reveal**: each reveal is recorded with who and when, and the number hides again after 30 seconds.
- The encryption key comes from `DATA_ENCRYPTION_KEY` (64 hex characters) if you set it. Otherwise one is created automatically in `DATA_DIR/.encryption-key`. **Back the key up and never change it.** Without it, stored SSNs can't be read.

## Rental car stages

Every rental car has a **stage**, which shows where it is in the rental cycle:

| Stage | Meaning |
|---|---|
| **Detailed** | Clean and ready to assign |
| **Assigned** | On the lot, assigned to a customer, waiting for delivery |
| **At Customer** | Delivered; the customer has it |
| **Dirty** | Back from a customer, needs cleaning |
| **Out of Service (OOS)** | Wrecked or mechanical issue, sitting in the shop. It asks for the reason. |

- **Changing a stage:** use the dropdown on the fleet list or on the car's page. The colored buttons above the fleet list show counts per stage and filter the list.
- **Automatic moves from jobs:** some stages change on their own, and the office can always override.
  - Assigning a **Detailed** car to a job → **Reserved**
  - The signed **rental drop-off** → **At Customer**
  - The signed **rental return** → **Dirty**
  - Canceling or reassigning a job sends a **Reserved** car back to **Detailed**
  - Automatic moves never touch a car marked OOS.
- **Stage history:** every change is logged on the car's page, with who made it and when, plus the total time spent out of service.
- **Picking a car for a job:** the job form lists cars by stage, with ready cars first, and warns before you assign a Dirty or OOS car.

## Fleet console (unchanged)

- Oil, registration and insurance reminders by email
- Cost logging, cost per mile and "review to sell" flags
- CSV export of all records

Fleet pages now also show which job each car is on.

## Ask Penny (help assistant)

**Ask Penny** is in the top menu of the office console, and it's the **?** button in the valet app's header. Penny is the app's built-in help assistant (an AI). Ask her how to do something and she'll walk you through it step by step.

- **She knows who's asking.** Answers fit your role (Admin, Office or Valet) and start from the screen you're on.
- **Her knowledge comes from this README.** When this guide changes, she picks it up within a minute, without a restart. If something isn't covered here, she'll say so and suggest asking the office or an admin.
- **She can't see your data.** She can't look up jobs, customers, cars or messages, so don't type customer personal info into her chat.
- **New** starts a fresh conversation. A conversation lasts until the browser tab is closed.
- Each person can ask up to 40 questions every 10 minutes.

**Setup:** set `OMNI_API_KEY` in Railway. Only the sections of this guide that match the question are sent with it (about 14,000 characters, `PENNY_GUIDE_CHARS`), so free models can take it, and a busy model gets one retry. Penny goes through OmniRoute, which sends her to free models (`OMNI_MODEL`, default `auto/best-text`). She only uses OpenAI (`OPENAI_API_KEY`, `gpt-4o-mini`) when OmniRoute isn't set up, or when `AI_PROVIDER=openai`. The parts receipt reader goes the same way, with a model that can read photos (`OMNI_VISION_MODEL`, default `auto/vision:free`). Questions go to the AI along with this guide and the person's name, role and current screen. Until the key is set, the button still shows, but Penny replies that she isn't set up yet.

## Site health check (E2E tests)

Every night at 2:17 AM (Arizona) a GitHub workflow (`.github/workflows/e2e.yml`) starts a **fresh test copy** of the app with an empty database, logs in as admin, loads the sample data, then opens every page of the office console, the valet app and the canvassing app and clicks every button (`e2e/crawl.js`). The run fails if a page throws a JavaScript error, the server answers with a 5xx error, or a visible button can't be clicked. It never touches the real database. Delete, remove and log-out buttons are skipped, and confirm boxes are answered **Cancel**.

- **Results:** GitHub → Actions → *E2E click test*. Each run has a summary table and an `e2e-report` download with screenshots of anything that failed. GitHub emails the repo owner when a scheduled run fails.
- **Run it now:** Settings → **Site health check** → **▶ Run tests now** (admins only). The card also lists the last few runs. This needs `GITHUB_TOKEN` in Railway: a fine-grained token (GitHub → Settings → Developer settings → Fine-grained tokens) for the DentCenter repo with **Actions: Read and write**. You can also press *Run workflow* on the Actions page.
- **Run it on your computer:** start the app (`APP_PASSWORD=changeme npm start`), then `npx playwright install chromium` once and `E2E_PASSWORD=changeme npm run e2e`. Use a throwaway `DATA_DIR`: the test adds sample data and clicks things. It refuses to run against anything but localhost.
- To keep the robot away from a button, add `data-e2e-skip` to it.

## Environment variables

| Variable | What it's for |
|---|---|
| `APP_PASSWORD` | The password for the first `admin` login |
| `SUPABASE_URL` | e.g. `https://abcd1234.supabase.co` (Supabase → Project Settings → Data API) |
| `SUPABASE_SERVICE_KEY` | The **secret** key (`sb_secret_…`) or the legacy `service_role` key (Supabase → Project Settings → API Keys). Server only; never put it in a web page. |
| `SUPABASE_BUCKET` | Optional. Defaults to `dentcenter`. The bucket is created automatically and is **private**. |
| `RESEND_API_KEY` *or* `SENDGRID_API_KEY` | For reminder emails and customer report emails |
| `EMAIL_FROM` | e.g. `Dent Center <reports@dentcenter.com>` |
| `MAILBOX_USER` / `MAILBOX_PASS` | The service@dentcenterphoenix.com mailbox: parts orders are emailed to dealers from it and their replies read from it. It also fills the console's ✉️ Inbox |
| `MAILBOX_OKC_USER` / `MAILBOX_OKC_PASS` | The Oklahoma City mailbox for the ✉️ Inbox. `MAILBOX_OKC_USER` defaults to `service@dentcenterokc.com`, so only the password is needed once the mailbox exists at Hostinger |
| `MAILBOX_NAME`, `SMTP_HOST`, `SMTP_PORT`, `IMAP_HOST`, `IMAP_PORT` | Optional. Defaults: The Dent Center, smtp.hostinger.com, 465, imap.hostinger.com, 993 |
| `APP_URL` | Your public address; it's linked in the emails |
| `DATA_DIR` | `/data` on Railway, which must be a mounted volume |
| `BACKUP_KEEP_DAYS` | Optional: how many daily database backups to keep in `DATA_DIR/backups` (default 14) |
| `TZ` | Defaults to `America/Phoenix`. Pickup reminders use this time zone. |
| `VAPID_SUBJECT` | Optional contact for the notification services, e.g. `mailto:office@dentcenter.com`. Defaults to the `EMAIL_FROM` address. |
| `QB_CLIENT_ID`, `QB_CLIENT_SECRET` | From your Intuit developer app (see QuickBooks Online above) |
| `QB_ENVIRONMENT` | `sandbox` while testing, `production` once Intuit approves |
| `CCC_WEBHOOK_TOKEN` | Long random value that CCC Secure Share must send to deliver estimates |
| `DATA_ENCRYPTION_KEY` | Optional 64-hex-character key for encrypting SSNs and QuickBooks tokens (otherwise one is created automatically in DATA_DIR) |
| `OMNI_API_KEY` | OmniRoute key for **Ask Penny**, the **parts receipt reader** and the **paper count sheet reader** (free models). Used first. |
| `OPENAI_API_KEY` | OpenAI key, used for Penny, the receipt reader and the paper count sheet reader only when `OMNI_API_KEY` isn't set (or `AI_PROVIDER=openai`) |
| `PENNY_MODEL` | Optional. The model Penny uses. Defaults to `gpt-4o-mini` (OpenAI) or `auto/best-text` (OmniRoute). |
| `UNIFI_API_KEY` | UniFi API key for the **Cameras** page. Full access to the recorder: keep it secret. |
| `UNIFI_CONSOLE_ID` | The shop recorder's console ID, for reaching it through UniFi's cloud (use this on Railway) |
| `UNIFI_HOST` | Instead of `UNIFI_CONSOLE_ID`, when the app runs on the shop network: the recorder's address, e.g. `https://192.168.1.1` |
| `UNIFI_ALLOW_SELF_SIGNED` | `1` to accept a local recorder's factory certificate. Only used with `UNIFI_HOST`. |
| `UNIFI_TZ` | Time zone for camera times. Defaults to `America/Chicago` (Dallas). |
| `UNIFI_SITE_NAME` | Name shown on the Cameras page. Defaults to "Dallas shop". |
| `GITHUB_TOKEN` | Optional. Fine-grained GitHub token with **Actions: Read and write** on the DentCenter repo, for **Run tests now** on Settings (see Site health check) |
| `SITE_HOSTS` | Optional. Domains that show the public website instead of the console. Defaults to `dentcenterphoenix.com,www.dentcenterphoenix.com` |
| `OKC_HOSTS` | Optional. Domains that show the Oklahoma City website. Defaults to `dentcenterokc.com,www.dentcenterokc.com`. Its address, phone and wording are in `CITIES` in `src/website.js` (OKC has no street address yet, so the site says "opening soon" — add `street`, `postal` and `open: true` there when it does) |
| `OKC_SITE_URL` | Optional. The OKC site's address for links and Google. Defaults to `https://dentcenterokc.com` |
| `SITE_URL` | Optional. The website's public address for the sitemap and canonical links. Defaults to `https://dentcenterphoenix.com` |
| `CONSOLE_URL` | Optional. The console address the website's Staff login page links to. Defaults to `APP_URL`, or the Railway address |
| `GITHUB_REPO` | Optional. Defaults to `kevanaenterprises-bot/DentCenter` |

Photos, signatures and PDFs are stored in Supabase Storage. The bucket stays private: every file is served through the app, which checks who is logged in. Without the Supabase variables, files are saved to the server disk under `DATA_DIR/files`. That's fine for testing.

The database (jobs, users, fleet) is a SQLite file in `DATA_DIR`, so the Railway volume must stay mounted at `/data`.

## Run locally

Requires Node 22.13 or newer.

```bash
npm install
npm run demo                       # optional sample fleet
APP_PASSWORD=changeme npm start    # http://localhost:3000  and  /driver
```

## Project layout

```
server.js           web server + all API routes
src/db.js           database tables and settings
src/auth.js         logins, roles, sessions
src/storage.js      Supabase Storage (or local disk)
src/pdf.js          condition report PDF
src/logic.js        fleet due dates, cost-per-mile, review flags
src/reminders.js    hourly fleet reminder emails
src/mailer.js       email via Resend or SendGrid (with attachments)
src/push.js         phone notifications (Web Push: VAPID + encryption, no extra packages)
public/calendar.js  pickup calendar + Schedule pickup form
public/notify.js    turning notifications on/off in the browser
public/sw.js        service worker that shows notifications when the app is closed
public/             office console (index.html, app.js, styles.css)
public/driver.*     valet phone app
public/chat.*       chat component shared by both apps
src/gsheet.js       Google Sheet two-way sync (with gsheet/DentCenterSync.gs in the sheet)
src/timeclock.js    Time clock with GPS (public/clock.js widget, public/timeclock.js admin page)
src/accounting.js   Accounting: chart of accounts, journal, automatic entries, reports (public/accounting.js)
src/backup.js       Daily database backup + admin download
src/pricechart.js   PDR price chart and pricing rules (public/pricechart.js: Settings → PDR price chart)
src/countsheet.js   Dent count sheets (public/countsheet.js + countsheet.css, shared by the console and the phone app)
src/repair.js       Repair orders from CCC estimate lines, labor timers, tech pay report (public/repair.js, public/tech.js)
src/pdftext.js      Reads the text (with positions) out of a PDF — no dependencies; also runs in a browser
src/mitchellpdf.js  Mitchell estimate PDFs (Progressive, Mercury …) → the same shape as cccpdf.js
src/cccpdf.js       CCC ONE PDF printouts (estimate, final bill, insurer estimate, self-audit, PDR worksheet) → the same fields and lines as the XML import
src/cameras.js      Security cameras: UniFi Protect snapshots (public/cameras.js page)
src/e2e.js          Site health check: starts the GitHub click test and lists its runs (Settings card in public/app.js)
e2e/crawl.js        The click test itself (Playwright): every page, every button
src/website.js      Public website (public/site/): Fleet Sales API, one-click listing, staff login page
src/kristy.js       Ask Penny help assistant (OmniRoute; answers from this README)
public/kristy.*     Ask Penny button + chat panel (both apps)
```


## Sales stats

**Sales stats** in the top menu (also a button on Canvassing). The sales team's daily numbers, with the same columns as the old SALES STATS sheet:

| Column | What it is | Where it comes from |
|---|---|---|
| **DRS** | doors knocked | counted from the canvassing app: different doors knocked that day |
| **HOME** | someone answered | counted from the canvassing app: knocks where someone came to the door |
| **N/N** | (to be defined) | the rep taps **＋** on their phone (Me → Sales stats) |
| **CARS** | signed up | counted from sign-ups in the canvassing app |

- **One rep:** like a rep's tab on the sheet. Weeks run down the page with Monday–Sunday across, each day showing DRS / HOME / N/N / CARS. Each week has a total, and a **MONTHLY** line follows each month (days out, per-day averages, HOME/DR, CARS/DRS). Move by month and show 1, 3, 6 or 12 months.
- **Team summary:** DOORS, HOME, N/N, CARS and days out per rep, with the sheet's ratios: HOME/DR, NN/HOME, CARS/NN, CARS/HOME, CARS/DRS and NN/DOOR. Pick this week, this month, 30 days, this year, last year, all time or your own dates.
- **Changing a number:** office staff click any number to change it. A typed number shows in blue; clear it to go back to the count. Reps can fix their own numbers for the last 30 days by tapping a day on their phone.
- **Daily goals** (admins): DRS 200, HOME 100, N/N 20 to start. They show in the column headers, and a day that reaches the goal is shaded green.
- **History from an old sheet (optional, not done yet):** an admin can import past daily numbers with `POST /api/sales-stats/import` (`{ rows: [{ rep, day, doors, home, nn, cars }] }`), e.g. the Addison SALES STATS sheet's rep tabs. Names that match a login by first name or username go onto that login. The others are kept under their name (marked *). When they get a login, an admin links them under **Old-sheet names without a login** and their history moves over.

## Canvassing

Door-to-door sales after a storm, built into Dent Center so every sign-up lands on the Customers grid.

**Office (Canvassing in the menu):**
- **Draw a territory:** click the corners of the hail swath on the map, then name it, set the storm date and assign a rep (or leave it open to every rep). The rep gets a phone notification.
- **The map** shows every door any rep has knocked, colored by status. Filter by rep, status and date. Click a pin to see its history, photos and job, or delete it. Click a territory to rename, reassign, redraw or delete it.
- **✉️ Letters to mail:** the letters reps sent while scouting, in tabs To print / Printed / Mailed / Canceled. Tick letters and **Print selected**. Each prints as the company **form letter** on its own page: the logo, the homeowner's name and address placed for a **#10 window envelope** (print one first to check the fit), the date, "Dear {first name}", the car the rep saw, and the **signature block of the rep who sent it** (their drawn signature, name, title, phone and email). Long letters shrink their type a little to stay on one page. Then **Mark mailed**. **The letter** section edits the wording: {first}, {name}, {car}, {address}, {date}, {signature}, {rep}, {rep_title}, {rep_phone}, {rep_email}, {web} are filled in per letter; **bold**, *italic*, __bold italic underlined__, ==highlighted==, "# " bullet headings and "- " bullets. **Preview** shows it with a real letter. Untick the address box to print without the address (plain envelopes).
- **Each rep's signature block:** in the phone app, **Me → ✉️ My letter signature**: title (e.g. Regional Sales Manager), phone, email, and a signature drawn with a finger. Until a rep sets it, letters are signed with just their name (and their login's phone and email).
- **House notes:** clicking any house on the map (knocked or not) shows the owner of record and a **📝 House notes** box. Type a note and click **Add note**; it stays on that house (matched by pin, parcel #, street address, or within about 15 m) and shows with the writer's name and time the next time anyone, office or rep, taps the house. Houses with notes get a 📝 on the map. Notes can be deleted by whoever wrote them, or by the office.
- **Leaderboard:** knocks, doors, talks, leads, sign-ups and close rate per rep, and what happened to each sign-up afterwards: in repair, delivered (task status DELIVERED or a Gone date) and paid (Checks Received), plus estimate totals.

**Reps (`/canvass` on their phone, "Add to Home Screen" to install):**
- **Map:** their GPS location, territories, and every door already knocked, so nobody knocks the same door twice. Street or satellite view.
- **Knock this door:** move the map until the red cross is on the house and tap the button. The street address fills in automatically. Pick what happened, add a note, the homeowner's name and phone, a come-back date, and damage photos. Tapping an existing pin updates it; knocking the same house twice updates the same pin.
- **Pins (the SalesRabbit set):** each door shows an icon in a colored circle, the same names, icons and abbreviations the team used in SalesRabbit. **ⓘ** on the map (or **What do these mean?** on the door screen) opens the **Pin guide**: what each one means and how it counts.
  - **Talked to them:** Customer **CX** ($, set by Sign them up), Hot lead **HL**, Hot lead multi **HLM** (more than one car), Appointment, Follow up **FU**, Multiple FUs **MF**. Hot leads, follow-ups and appointments ask for a come-back date.
  - **Nobody answered:** No answer **NA**, Knocked multiple **KMF**.
  - **From the street (not knocked):** Scouted **SCO**, Light **L** / Good **G** / Heavy **H** damage. These count as scouted, not as doors knocked, and show under Follow-ups to knock later.
  - **Not a sale:** Not interested **NI**, Spent **SP**, Too old **TO**, No coverage **NC**, No damage **ND**, Repaired **Rep**, Do not knock.
  - Doors pinned before keep their status under the new name: Interested → Hot lead, Come back → Follow up, Not home → No answer, Signed up → Customer.
- **✉️ Send a letter (scouting):** for a car with hail damage parked at a house. On the door screen, tap **Send a letter**. The name is filled in from the house's **owner of record** (public property records, turned from "SMITH JOHN & MARY" into "John & Mary Smith"; trusts and companies are left blank = "Current Resident"). Check the address, describe the car (e.g. "White Honda Accord"), tap Light / Good / Heavy damage, add a note for the office if needed, and **Send to the office**. The house gets a damage pin. One letter per house every 60 days (the app warns if someone already sent one). No letters to Do not knock houses or customers who already signed up. No DMV or license plate data is used.
- **House notes:** the door screen has the same **📝 House notes** box as the office map: notes left by anyone on that house, plus Add note. Unlike "Note for this knock", a house note isn't tied to one visit and doesn't count as a knock. Adding a note on a house with no pin drops a **Scouted** pin there (picking a status and Save still updates it), and houses with notes show a 📝 on the reps' map too.
- **Sign them up:** the company's sign-up form on the phone: customer information (work, home and cell phones, rental needed and rental coverage), vehicle (with VIN scan), insurance and adjuster, an **estimated total**, and the **repair authorization and direction to pay**, which the customer reads and signs once with a finger. Damage and prior damage are documented with photos instead of the paper form's damage table and drawing. The direction to pay names the repair facility (The Dent Center LLC, 15200 Midway Rd, Addison, TX 75001, Tax ID #800276747) and says checks are payable to the Dent Center only and **mailed to Dent Center, 905 South Bluffview Dr, Lucas, TX 75002**. A **one-page** PDF is saved to the job (Documents, kind Authorization) and emailed to the customer, with a signing record (time, GPS, IP). The estimated total goes into the job's ESTIMATE $ column. It creates a job on the Customers grid with the next job number, SALES PERSON set to the rep, the door notes, and the damage photos attached to the job. The rep's name is added to the Sales People list. If the phone number is already on a job, the rep is asked before a second job is made.
- **Follow-ups:** come-backs and appointments, grouped Overdue / Today / Coming up, with call and directions buttons.
- **Privacy between reps:** every rep sees every door on the map (so nobody knocks the same door twice), but only the rep who signed a customer up sees that job's number, status, estimate, payment and the homeowner's phone and email. Other reps just see "Signed up by <rep>".
- **Leaderboard** and **Me:** today's and this week's numbers, their territories, and how each of their sign-ups is doing in the shop.

**🌩️ Hail swath (office map and the reps' map):** pick a storm day and the map shows where it hailed, in four see-through bands under the pins: **yellow** ¾–1" (penny to quarter, edge of the storm), **orange** 1–1½" (quarter to ping-pong, prime canvassing), **red** 1½–2" (ping-pong to hen egg), **purple** 2"+ (golf ball and up, the damage core). White pins with a size are hail the **National Weather Service** had reported that day (tap one for where, when and who reported it). Use **Draw a territory** to outline the swath and hand it to a rep.
- **Where it comes from:** NOAA's free radar hail estimate (MRMS "MESH", the biggest hail over 24 hours at each ~1 km spot), from NOAA's public archive on AWS, and the NWS Local Storm Reports from the Iowa Environmental Mesonet. Same kind of radar data the paid hail maps start from, but no meteorologist checks it. **Radar estimates can run big**, so quote the NWS reports at the door, not the colors.
- **Storm day = 5 a.m. to 5 a.m.** Arizona time, so an afternoon or evening storm is all on one day. Today's storm keeps updating; a finished day is worked out once and saved. The archive starts **October 2020**.
- The first look at a storm day takes up to a minute (the NOAA file for the whole country is downloaded and cut to your area). After that it's instant.
- **Setup:** deploy `hail-service/` as its own Railway service named `hail` (Dockerfile build, root directory `hail-service`, no public domain), then set the app's `HAIL_URL` to `http://hail.railway.internal:8080`. Optional: set the same long random `HAIL_TOKEN` on both. Without `HAIL_URL`, the 🌩️ buttons don't show. Check it with `python3 hail-service/test_swath.py`.
- **🔍 Sharp close-up (storm replay):** zoomed in to about a town or closer (map zoom 10+), the replay stops stretching the Iowa Mesonet radar pictures (they stop getting sharper at about 12 miles across) and draws the radar's **own scan** instead: one value every 250 m along each beam, a beam every ½°, colored exactly as measured with no smoothing. The panel shows **🔍 Sharp close-up** while it's on. It comes from the free NEXRAD Level II archive on AWS (`unidata-nexrad-level2`; NOAA's old `noaa-nexrad-level2` bucket was retired), read by the hail service (`hail-service/closeup.py`, only the first ~1 MB of each scan). Reflectivity only; 🌀 Velocity stays on the Iowa pictures. A frame with no scan in the archive quietly goes back to the Iowa picture. Needs the same `HAIL_URL`; check it with `python3 hail-service/test_closeup.py`.

**🔎 Storm finder (office, Storm finder in the menu):** the biggest hail anywhere in the lower 48, so a mobile crew can pick where to go next.
- **The list:** every hail storm of the last 3, 7, 14, 30 or 60 days, worst first (or newest first, or by the biggest city hit). Each storm shows its biggest hail (with the size name: golf ball, baseball…), the day, how many reports and how many were 2"+, the towns in the reports, and **the cities of about 100k+ people within 15 miles of a 1"+ report** with their population, so you can tell a storm that hit a city full of cars from one that hit open farmland. **Reports ▾** shows the biggest reports with time, who reported it and their notes.
- **🗺️ Open the swath** opens the Canvassing map on that storm with the radar hail swath for that day, ready to **Draw a territory**. **Google Maps ↗** opens the spot in Google Maps.
- **What counts as a storm:** the hail reports of one storm day (5 a.m.–5 a.m. Arizona time) within 25 miles of each other. **Catastrophic** = 2¾" (baseball) or bigger, or 8+ reports of 2"+. **Major** = 2"+, or 3+ golf-ball reports. **Significant** = 1½"+.
- **Where it comes from:** the National Weather Service's Local Storm Reports (spotters, police, the public), from the Iowa Environmental Mesonet's free feed, the same one as the swath's white pins. Checked every 15 minutes while someone has the page open. Reports keep coming in for a day or two after a storm; after that a day is saved and never fetched again. Spotters don't cover every town, so always check the swath before sending anyone. City populations are in `src/us-cities.js` (2020 census, approximate).
- **🔔 Catastrophic storm alert:** every 20 minutes the server checks today's and yesterday's storms. When one meets the rule (default: **2"+ hail within 25 miles of a city of 100k+**), the people picked under **Alert settings** get a phone notification and the listed emails get an email. One alert per storm, and one more if it grows by ¾" or more. Until an admin picks people, every admin gets it. Each person turns on notifications once per device with **🔔 Get alerts on this device** (on iPhone, add the console to the Home Screen first). **Send a test alert** sends a sample to everyone on the list. Only admins can change the settings. The alert doesn't run when `DISABLE_SCHEDULER=1`. Emails need `RESEND_API_KEY` or `SENDGRID_API_KEY`, and the link in them uses `APP_URL`.
- **No setup:** the Storm finder doesn't need the hail service. Without `HAIL_URL`, **Open the swath** just moves the map to the storm.

**👣 Rep trails (where each rep walked):**
- **Rep's phone:** tap **👣** on the map (or **Me → 📍 Start shift**), read what's shared, and tap **Start shift and share my location**. A green **● Sharing location** pill stays at the top of every screen; tap it to **End shift**. Sharing also turns itself off after 14 hours.
- **Only while the app is open on screen.** A web app can't use GPS when the phone is locked or the rep is in another app, so the trail has gaps then. While sharing, the app keeps the screen awake. GPS with the screen on drains the battery, so reps should bring a charger.
- The phone saves a point every ~15 m walked (or once a minute standing still), ignores fixes worse than 60 m, and sends them in batches. Points taken without signal wait on the phone and go up later.
- **Office map:** the **👣 Trails** dropdown shows today, yesterday or the last 7 days. It follows the **All reps** filter. Each rep's path is drawn in their own color, with a white edge so it shows on satellite. A hollow circle marks where they started, and a dot with their name shows where they are now (faded when they stopped sharing or GPS hasn't updated for 10 minutes). Today's trails update live. The line breaks where the phone stopped sending for 5+ minutes or jumped 400+ m (driving to the next street).
- **Colors:** every rep gets a color automatically. Click a name in the trail key under the map to pick a different one.
- Reps never see each other's trails. Points older than 90 days are deleted (`TRACK_KEEP_DAYS` changes that).

**Setup:** add each rep under **Users** with the **Rep** role. Nothing else is required.
- Maps use OpenStreetMap street tiles and Esri satellite imagery, and addresses come from OpenStreetMap's Nominatim service (at most one lookup a second, cached). Both are free for light use. For heavy use, set `MAP_TILE_URL` (and `MAP_TILE_ATTRIBUTION`) to a paid tile provider, and `GEOCODER_USER_AGENT` to something that identifies your company.
- The map library (Leaflet) is installed by `npm install`.
