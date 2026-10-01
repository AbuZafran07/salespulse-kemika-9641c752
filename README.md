# Sales Pulse

Build a web-based Sales Performance Control System (not just a dashboard) for a multi-segment distribution company.

SYSTEM GOAL

This application must function as:

1. Personal Performance Dashboard (like attendance system style)

2. Team Control Dashboard

3. Executive Sales Control Panel

4. Segment Performance Monitor (B2G, B2B, B2C/E-Commerce)

The system must implement adaptive UI based on Role-Based Access Control (RBAC).

Language: English

Currency: IDR (Rp)

Timezone: Asia/Jakarta

Date Format: DD MMM YYYY

----------------------------------------

ORGANIZATIONAL ROLES (Business Hierarchy)

----------------------------------------

1. Sales Manager

2. Supervisor

3. Sales Person

4. Representative Management

----------------------------------------

SYSTEM ACCESS ROLES (RBAC)

----------------------------------------

1. Super Admin

2. Admin

3. Staff

4. Viewer

RBAC determines:

- What data is visible

- What data is editable

- Which dashboard version is shown as landing page

----------------------------------------

NAVIGATION STRUCTURE

----------------------------------------

Sidebar Menu:

1. Dashboard (Adaptive Landing)

2. My Performance

3. Team Performance (if user has subordinates)

4. Segment Performance

5. Pipeline & Forecast

6. Revenue & Margin

7. Product Performance

8. AR & Cashflow

9. Admin Panel (RBAC restricted)

Global Filters (top bar):

- Date Range (MTD, QTD, YTD, Custom)

- Segment (B2G, B2B, B2C, All)

- Sales Person

- Region

- Product

- Account

----------------------------------------

ADAPTIVE DASHBOARD LOGIC

----------------------------------------

1) SALES PERSON VIEW (Default Landing: My Performance)

Show only:

- Personal Target (MTD/YTD)

- Personal Revenue

- Achievement %

- Gross Margin %

- Pipeline Value

- Weighted Forecast

- Activity Log (weekly)

- Deals nearing expected close date

- Overdue invoices for their accounts

Cannot see:

- Other sales performance

- Company global revenue

- Global AR summary

----------------------------------------

2) SUPERVISOR VIEW (Default Landing: Team Performance)

Show:

- Team Target vs Actual

- Achievement per Sales

- Ranking table

- Margin compliance per sales

- Activity productivity per sales

- Team pipeline health

- Deals stuck alerts

- Overdue invoice by sales owner

Supervisor can click any sales → open their personal profile page.

----------------------------------------

3) SALES MANAGER VIEW (Default Landing: Executive Summary)

Show:

- Total Revenue (MTD & YTD)

- Total Target Achievement %

- Revenue split by Segment (B2G/B2B/B2C)

- Gross Margin %

- Total Outstanding AR

- Pipeline 30/60/90 days

- Forecast reliability

- Segment comparison charts

No need to display daily activity details.

----------------------------------------

4) REPRESENTATIVE MANAGEMENT VIEW (Default Landing: Channel Performance)

Show:

- Revenue per representative/distributor

- Target vs actual per channel

- Margin per channel

- Region coverage

- Slow moving products per channel

- AR aging per representative

- Distributor pipeline

----------------------------------------

SEGMENT PERFORMANCE REQUIREMENTS

----------------------------------------

The system must support 3 segments:

1. B2G (Institutional / Government)

2. B2B (Private Sector)

3. B2C / E-Commerce

Each segment must have customized KPIs:

B2G KPIs:

- Tender win rate

- Average deal size

- Lead time PO → Payment

- AR aging health

- Repeat project rate

B2B KPIs:

- New customer growth

- Repeat order rate

- Conversion rate (Prospect → Paid)

- Average order value

- Margin compliance %

B2C KPIs:

- Revenue per marketplace

- Conversion rate

- Top SKU

- Refund rate

- Contribution margin

----------------------------------------

PERSONAL PROFILE PAGE STRUCTURE

----------------------------------------

When clicking a Sales name:

Header:

Name

Region

Segment

Supervisor

Tabs:

1. Overview

2. Revenue Trend

3. Pipeline

4. Activity Log

5. Margin Compliance

6. Accounts List

7. Coaching Notes (Supervisor only editable)

----------------------------------------

CORE KPI CALCULATIONS

----------------------------------------

Revenue MTD/YTD = Sum(invoice.net_sales)

Gross Margin % = gross_profit / net_sales

Target Achievement % = actual / target

Pipeline Value = Sum(open deals value)

Weighted Forecast = Sum(deal_value * probability)

Conversion Rate = Paid Deals / Total Deals

AR Aging = Bucket by due_date vs current_date

Margin Compliance = % invoices above margin threshold (configurable, default 17%)

----------------------------------------

ALERT SYSTEM

----------------------------------------

Status Indicator Colors:

Green = >=100% achievement

Yellow = 80–99%

Red = <80%

Alerts:

- Deal stuck > configurable days

- Invoice overdue > 30 days

- Margin below threshold

- Activity below minimum weekly target

----------------------------------------

DATA STRUCTURE (MINIMUM TABLES)

----------------------------------------

Users

Accounts

Targets (monthly per segment and per sales)

Deals (pipeline)

Invoices

Invoice Items

Products

Sales Activities

Representative Channels

Discount logs

Audit Logs

----------------------------------------

ADMIN FEATURES

----------------------------------------

Super Admin:

- Manage users & RBAC

- Configure KPI thresholds

- Set margin minimum %

- Edit targets

- View full company data

Admin:

- Manage accounts, products, deals

- Import CSV (Invoices, Targets, Accounts)

Staff:

- Input pipeline & activities

- Update deal stages

Viewer:

- Read-only access based on assigned scope

----------------------------------------

UI/UX REQUIREMENTS

----------------------------------------

- Responsive design (desktop-first)

- Clean executive style

- Clear KPI cards with icons

- Fast filtering

- Export to PDF and Excel

- Server-side pagination

- Empty state design

- Demo seeded data

----------------------------------------

FINAL OBJECTIVE

----------------------------------------

The system must function as:

1) Personal Sales Control System

2) Team Performance Monitoring Tool

3) Executive Revenue & Margin Control Panel

4) Multi-Segment Sales Intelligence Dashboard

Build full-stack web app with authentication, RBAC logic, database schema, KPI engine, and all pages described above.

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://salespulse-kemika.lovable.app

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/3394b12c-a321-411c-b192-2d922a75dd2b).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
