# Counterlot demand test: launch plan

Draft for Zach, 2026-12-06. Nothing here is started: no account is opened, no money is spent, no note is sent. Every step
that spends, signs up, sends or posts is Zach's to approve and do.

The test, from [the brief](https://github.com/gebs2180/autonomy/blob/main/briefs/2026-12-04-card-shop-release-drawings.md):

- **Prediction (written before the test, never edited):** 3% of visitors from the search ad join the waitlist.
  Needed: 200 ad visitors, about 6 signups. Under 100 visitors, the result means nothing. Confidence: low.
- **Visitors** are the ad platform's click count; page views from `/admin` are a cross-check (decision, Zach,
  2026-12-05). Direct notes don't count toward the prediction.
- **Links**, exactly: `https://counterlot.autoshed.app/?utm_source=ads` for the ad and
  `https://counterlot.autoshed.app/?utm_source=direct-note` for notes.

## Before anything starts

These come first. Each is a pre-launch item that is still open or unconfirmed.

1. `privacy@autoshed.app` must receive mail. The privacy note on the page tells people to write there, and autoshed.app
   had no MX records on 2026-12-05. Zach sets up routing, then sends a test message.
2. The preview shows "$9.99 a month" and the form has no release question (PR 3 merged; confirm it is deployed).
3. One real signup with the Turnstile check works, and shows in `/admin` and the CSV. Delete the test row afterwards.
4. Read [counterlot-drawing-law.md](https://github.com/gebs2180/autonomy/blob/main/docs/research/counterlot-drawing-law.md)
   again with the ad text below in hand. The ads sell software to shops, offer no prize and take no money, and never say
   "raffle", "lottery", "giveaway" or "win". That is the line to hold. Zach's rule (2026-12-05): anything that would need
   a lawyer is dropped, so if Google's review flags the ads as gambling, stop and drop the ad rather than argue.

## 1. Search ads (Google Ads)

### Account and billing, in Zach's name

Use a Google account that belongs to Zach and to no employer. Business name "Autoshed" or Zach's own name, whichever
the form accepts. Google may ask for identity or business verification before ads run: that is Zach's to complete.

1. Go to ads.google.com and start a new account. When it pushes "Smart mode" or a guided setup, switch to **Expert
   mode** and choose **Create an account without a campaign**.
2. Set country US, time zone Eastern or Pacific (pick one and keep it: daily numbers follow it) and currency USD.
   Neither can be changed later.
3. Billing: choose **manual payments** (prepay) if Google offers it for the account, and load only the option's total
   cap (below). A prepaid balance is the hardest spending cap there is. If only automatic payments are offered, rely on
   the daily budget and campaign end date below, and look at spend every day.
   [Google: a billing period never charges more than days times the average daily budget](https://support.google.com/google-ads/answer/10486536),
   but a single day can run over, so the end date matters.
4. Create one Search campaign. Goal: **Website traffic**, not leads, sales or "conversions". Turn off every option that
   widens reach: **Search Partners**, **Display Network** and, if shown, **AI Max** or keyword expansion.
5. Bidding: **Manual CPC**, with "Enhanced CPC" off if offered, or **Maximize clicks** with a **maximum CPC bid limit**
   of $8 (the top of the range below). Do not choose a conversion-based strategy: there is no conversion data to learn
   from, and it would chase the wrong visitors.
6. Daily budget, start date and **end date** come from the budget option Zach picks in section 2.
7. Leave **auto-tagging** on. It adds a `gclid` to the address. The page ignores it (traffic from `?utm_source=ads&gclid=...`
   is counted as `ads` and nothing is stored).
8. Ad schedule: all day, all week. Shop owners read email and search at odd hours, and the volume is too small to carve
   up.

### Conversion tracking: none

Don't set up Google Ads conversion tracking or install a Google tag. It would need cookies or a script, which breaks the
page's "no cookies, no third-party analytics" promise and its Content-Security-Policy, for a number we already get
from `/admin` (signups by source). The ad platform's click count is the visitor count.

### Targeting

- **Location:** United States, **Presence** ("people in or regularly in your targeted locations"), not "interest".
- **Start national.** The expected search volume is small: a regional start would stretch the test past any budget
  below. Region comes second: if national clicks are fine but signups are zero, a later retest could target one metro
  that matches the outreach city. This is a choice for Zach after the first result, not now.
- The ads advertise software to shops and offer no prize. If Zach wants to keep NY, FL and RI out anyway (the law
  research's default exclusions for drawings), add them as excluded locations: it costs a few percent of clicks. Optional.
- **Language:** English.

### Keywords and match types

Aimed at shop owners (people who run a counter), not people who want to enter something. Use **phrase match**
(`"like this"`) and **exact match** (`[like this]`). **No broad match**: it pulls in collectors.

| Keyword                                  | Match         | Why                                                                            |
| ---------------------------------------- | ------------- | ------------------------------------------------------------------------------ |
| card shop release drawing software       | phrase, exact | Names the product and the buyer.                                               |
| card shop raffle app                     | phrase, exact | The brief's phrase. Shop owners call it a raffle even though our copy doesn't. |
| game store raffle software               | phrase        | Shops that sell cards also sell games.                                         |
| hobby shop preorder raffle               | phrase        | Pre-order raffles are the workaround in the brief's evidence.                  |
| stop scalpers card shop                  | phrase, exact | The brief's phrase.                                                            |
| how to stop scalpers at my card shop     | phrase        | Owner wording ("my shop").                                                     |
| fair release system for card store       | phrase        | Describes the product without a brand.                                         |
| limit one per customer card shop release | phrase        | The shop's own workaround.                                                     |
| hobby store release day line management  | phrase        | Owner's problem, no tool named.                                                |
| tcg store allocation software            | phrase        | "Allocation" is retailer language.                                             |

"Raffle" appears in two keywords because that's how owners search. Keywords aren't shown to the public, but Google's
review looks at them too. If the account is flagged for gambling, remove those two first, and see the stop rule in
the "Before anything starts" list.

**Negative keywords** (add at campaign level as **phrase match** negatives):

- Entrants and winners: `win`, `winner`, `winners`, `enter`, `entry`, `entries`, `join`, `sign up for`, `giveaway`,
  `sweepstakes`, `results`, `drawing results`, `how to get`, `where to buy`, `in stock`, `restock`, `preorder` (alone), `tickets`
- Free-seekers and learners: `free`, `jobs`, `salary`, `course`, `reddit`, `youtube`, `template`, `excel`, `google
forms`, `diy`
- Collector terms: `near me`, `today`, `tonight`, `online`, `sale`, `cheap`, `price`, `value`
- Trademarked terms, so the ads never appear on them: `pokemon`, `pokémon`, `pikachu`, `mtg`, `magic the gathering`,
  `yugioh`, `yu-gi-oh`, `lorcana`, `one piece`, `disney`, `nintendo`, `topps`, `panini`, `ticketmaster`, `nike`, `walmart`,
  `target`, `best buy`, `shopify`
- Other tools by name, to avoid brand-trademark friction: `panagora`, `superswipe`, `dash checkout`, `tcg party`, `cloora`

Check the **search terms report** each day (Campaigns, Insights and reports, Search terms). Add anything off-target
(a collector asking how to enter) as a negative. Keep a short list of those added.

**Search volume and CPC are unchecked estimates.** I did not run Keyword Planner (it needs an account). Before the
launch, Zach opens **Tools, Keyword Planner, Get search volume and forecasts**, pastes the keywords, and reads the
monthly range and the suggested bid: that replaces the guesses below. The brief already warned volume "may be too low
to deliver the visitors".

### Ad variants (responsive search ads)

Say "drawing" or "release draw", never "raffle" or "lottery". No Pokémon or other brand names. Final URL for all:
`https://counterlot.autoshed.app/?utm_source=ads`. Display path: `counterlot.autoshed.app / card-shops / drawings`
(paths are up to 15 characters each; Google shows the final URL's domain). Character counts are in brackets; headlines
allow 30, descriptions 90
([Google: responsive search ads](https://support.google.com/google-ads/answer/7684791)).

Create one responsive search ad per variant in the same ad group (the limit is three). All headlines mix, so every
combination must read fine, and none should promise a product that doesn't exist: the page says it isn't built yet, so
the ad says "early access" and "waitlist".

**Variant A: the problem and the fix**

- Headlines: Fair Card Release Drawings [26], One Entry Per Person [20], Pickup At Your Counter [22], Stop Scalpers At
  Release [24]
- Description 1: Sell hot releases by fair drawing: one entry per person, pickup at your counter. [80]

**Variant B: the steps**

- Headlines: Release Draw For Card Shops [27], Fewer Scalpers, Calmer Lines [28], Early Access Waitlist [21]
- Description 1: Share a link, entries close, winners get a pickup code. Join the early-access waitlist. [87]

**Variant C: the customer side**

- Headlines: Drawings For Local Card Shops [29], Pick Winners At Random [22], Early Access Waitlist [21]
- Description 1: Your customers enter free and pick up at your shop. Tell us what your shop needs. [81]

Google wants at least 3 headlines and 2 descriptions per ad: reuse another variant's description as the second and
add the unused headlines from the other variants, so each ad has the full set. Leave nothing pinned, so Google can learn
which combination clicks, and judge by clicks alone: we have one metric that matters, signups, and too few to split.

### Estimates (unchecked)

- **CPC:** I found no CPC for this niche. General benchmarks found in search results (pages not opened, so figures are
  as the result summaries gave them): [about $5.42 across industries
  (WordStream, 2026)](https://www.wordstream.com/blog/2026-google-ads-benchmarks); [about $5.34 for B2B non-brand search
  (Dreamdata)](https://dreamdata.io/blog/benchmark-google-search-non-branded-ads); [about $5.87 for B2B services
  (The Ad Spend)](https://theadspend.com/benchmarks/google-ads-search-b2b); [$8.50 to $14.00 for B2B SaaS non-brand
  (Foundry CRO)](https://foundrycro.com/blog/google-ads-benchmarks-by-industry-2026/). A niche phrase from small
  retailers may cost less, since few bid on it. I use **$2 to $8** as a planning range. Keyword Planner replaces it.
- **Volume:** unknown. The brief's only count is zero ("no search volume or thread count"). Treat any plan that
  needs many clicks per day as unproven until Keyword Planner says otherwise.
- **Click-to-signup:** the brief's 3% is the prediction, not an estimate to plan around.

## 2. Budget options

All three stop at 200 clicks or the total cap, whichever comes first. 200 clicks is the threshold: under 100 means
nothing. Totals use the $2 to $8 planning range, so the cheap end of each row is a hope.

| Option     | Daily budget | Total cap | Campaign length | Clicks at $2         | Clicks at $4         | Clicks at $8           |
| ---------- | ------------ | --------- | --------------- | -------------------- | -------------------- | ---------------------- |
| **Low**    | $20          | $400      | 20 days         | 200 in 20 days, $400 | 100 at the cap       | 50 at the cap          |
| **Middle** | $40          | $800      | 20 days         | 200 in 10 days, $400 | 200 in 20 days, $800 | 100 at the cap         |
| **High**   | $80          | $1,600    | 20 days         | 200 in 5 days, $400  | 200 in 10 days, $800 | 200 in 20 days, $1,600 |

How to read it:

- **Low** only works if clicks cost about $2. At $4 or more it ends with 100 clicks or fewer, which "means nothing"
  by the brief. Pick it only if $400 is the most Zach will risk.
- **Middle** gets 200 clicks up to a $4 CPC.
- **High** gets 200 clicks across the whole range, and spends up to $1,600 to find out. Its daily budget is large for
  a niche with little search volume: if volume, not budget, is the limit, it spends no more than Middle.

Spend is not the only ceiling: if the keywords have little volume, clicks come slowly whatever the budget. Rule: if
after 14 days the campaign has **under 100 clicks and budget isn't the limit** (the campaign shows no "limited by
budget" status), stop and tell the main session. Don't switch to broad match to fill the gap: those clicks are
collectors, and a signup rate from them tells us nothing about shop owners.

**Recommendation:** Middle, because it reaches 200 clicks for a CPC up to $4 at $800 at most, and caps the loss at a figure
Zach can name in advance. This is Zach's call.

### Hard stop

Stop at **200 ad clicks or the total cap in dollars, whichever comes first**.

1. Set the campaign **end date** to start date plus the length in the table, so it stops itself even if nobody looks.
2. Set the **daily budget** from the table. Google can spend up to about twice the daily budget on one day, so the cap
   isn't safe on daily budget alone: see step 3.
3. Zach checks clicks and cost once a day (see section 4). On the day clicks reach 200, or total cost reaches the
   cap, he pauses the campaign the same day.
4. With prepaid billing, load no more than the total cap. When the balance is gone, ads stop.
5. No top-ups and no budget raises during the test. A raise is a new decision for Zach, and the prediction stays as it
   was written.

## 3. Outreach (direct notes)

Notes don't count toward the prediction. They show whether shop owners respond at all, and cost nothing but time.
Nothing is sent until Zach approves the final text and the list.

### Note template (email or in person)

Subject: `A fair way to sell your next hot release?`

> Hi [first name],
>
> I'm Zach. I'm testing an idea and would like a shop owner's honest opinion.
>
> It's a simple way for a card shop to sell a hot release by drawing instead of a line. Customers enter free, one entry
> per person. Winners get a pickup code and buy at your normal price, at your counter. Nobody pays to enter.
>
> It isn't built yet. There's only a page with the idea and a waitlist, and I'm checking whether it's worth building:
> https://counterlot.autoshed.app/?utm_source=direct-note
>
> If it isn't for you, reply "no" and I won't write again. If you have a minute, I'd like to know how you handle
> release day now.
>
> Zach [last name]
> [your email, and your phone if you're OK with it]

Rules for the note:

- Send each email to one person, by hand. No bulk tool, no mail merge, no tracking pixels.
- Real name, real return address, honest subject, and an easy way to say no (the template does this). Commercial email
  in the US also carries a postal address requirement under CAN-SPAM: add one that is Zach's to share, or use in-person
  visits and phone for shops where he doesn't want to.
- No Pokémon names, logos or card art. Say "card releases" or "a hot release".
- In person: hand over a card with the link, or show the page on a phone. Say the same thing: not built yet, checking
  interest.
- Don't send to a shop twice. One follow-up at most, a week later, and only if Zach wants it.

### Building the list (15 to 25 independent card shops)

**Not built yet.** I need the city or region from the main session. Method, from public listings only:

1. Search Google Maps (and Apple Maps or Yelp as a cross-check) for `trading card store`, `hobby shop`, `comic and card
shop`, `game store` and `collectibles store` inside the chosen area.
2. Keep independent shops: one location or a small local group. Drop chains (big-box stores, national hobby chains)
   and online-only sellers. Drop shops that sell no sealed trading card product, and shops that look closed (no hours,
   no activity in the last year).
3. Prefer shops that run release nights or take preorders: their pages and social profiles say so. These are the buyers
   in the brief ("hot sealed releases", "more buyers than stock").
4. For each shop, write down: name, address, public phone, the contact email printed on their own site or listing, the
   owner's name if it's public on the site, whether they mention a release event or preorders, and the date checked.
   Public business contact details only. No personal social accounts, no scraping, no lookups of private data.
5. Rank by release activity and distance for in-person visits. Stop at 25. Fewer than 15 means widen the radius, not
   lower the bar.
6. Keep the list in a private place (not this public repo): it holds contact details.

## 4. Measurement

### Record daily (same time each day)

| Date (UTC) | Ad clicks (Google Ads) | Ad cost to date | Page views `ads` (`/admin`) | Signups `ads` (`/admin`) | Note views and signups, `direct-note` | Search terms added as negatives |
| ---------- | ---------------------- | --------------- | --------------------------- | ------------------------ | ------------------------------------- | ------------------------------- |

- **Ad clicks and cost:** from Google Ads, campaign view, for the day, plus the running total. These are the visitors
  (decision, 2026-12-05).
- **Views and signups:** from the `/admin` view, by day and source. Views are a cross-check: they count page loads, not
  people, and exclude bots and prefetches, so they run below clicks. A large gap, either way, is a finding: say so.
- The Google day and `/admin` UTC day differ by a few hours: compare totals, not single days.
- Keep the table in a private note or the main session's, not in this repo, until the result is in.

### When to read the result

Read it **once**, on the first of: the 200th ad click, or the spending cap. Not before. Don't read the signup rate
while the test runs and then change anything because of it.

- **Signup rate** = signups with source `ads` divided by total ad clicks.
- **Compare to the prediction** (3%, about 6 signups at 200 clicks, written before the test):
  - Under 100 clicks: the result means nothing. Record it as "not enough traffic", not as a miss.
  - 100 or more clicks: report rate, clicks, signups and spend. "Matched" is Zach's call; for scale, 6 signups at 200
    clicks is on target and 0 to 2 is clearly under.
- Read the signups themselves: shop email, shop name and city, if given. Count real shop owners, since some will be
  collectors with a shop-looking address. Write the count beside the rate.
- Direct-note signups and replies are reported separately and are not used for the rate.
- Record the result in the brief's **Results** section in `gebs2180/autonomy` (dates run, visitors, signups, rate,
  matched or not, and Zach's decision with his name and date). The brief's prediction is not edited.

### Entry for `docs/metrics.md` (in `gebs2180/autonomy`)

When ads start, change the Counterlot row's stage to `testing (ads running)`. When the test ends, update it with cash
spent only. For the row:

- **Cost (USD):** the total ad spend from Google Ads, as a number (for example `412.60`). Cash for this idea only: the
  Anthropic and Cloudflare charges for it are added if they are known. Hours are logged separately and not turned into
  dollars.
- **My hours:** Zach's hours on setup, daily checks and notes, rounded to a quarter hour.
- **Stage:** `testing`, then `building` or `retired` after Zach's decision. Build decided, Live and the rest stay blank
  until then.

Example, to fill in after the test:

```
| [card-shop-release-drawings](../briefs/2026-12-04-card-shop-release-drawings.md) (Counterlot) | testing (ad test finished, decision pending) | <ad spend> | <hours> | | | | | | |
```

## 5. Checklist for Zach, in order

Times are estimates.

| #   | Step                                                                                                                                                                                                                                                                  | Time                                     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| 1   | Set up mail routing for `privacy@autoshed.app` and send a test message to it.                                                                                                                                                                                         | 20 min                                   |
| 2   | Open the preview, check "$9.99 a month" and the form. Join the waitlist once with a real shop-style email, finish the Turnstile check, then look in `/admin` and the CSV, and delete the test row.                                                                    | 15 min                                   |
| 3   | Read this plan. Choose a budget option (Low, Middle or High) and the start date. Tell the main session.                                                                                                                                                               | 15 min                                   |
| 4   | Create the Google Ads account in his name, as in section 1: Expert mode, US, USD, time zone, billing (manual if offered). Complete any identity or business verification Google asks for.                                                                             | 30 to 60 min, plus any verification wait |
| 5   | Run Keyword Planner on the keyword list. If volume is tiny for all of them (under a few hundred searches a month in total), stop and tell the main session before spending anything. Replace the planning CPC with the suggested bids and re-check the budget option. | 20 min                                   |
| 6   | Build the campaign: Search, Manual CPC or Maximize clicks with the $8 limit, no Search Partners or Display, US presence, keywords and match types, negatives, three ads, final URL with `?utm_source=ads` exactly, daily budget, start date and end date.             | 45 min                                   |
| 7   | Submit for review. Fix any policy notice by removing wording or dropping the two "raffle" keywords, not by arguing. If it's flagged as gambling again, stop and tell the main session.                                                                                | 10 min, plus review wait (often a day)   |
| 8   | When ads run: open the final URL by hand, once from a phone, and check `/admin` counts a view with source `ads` the next day.                                                                                                                                         | 10 min                                   |
| 9   | Each day: fill in the daily row (clicks, cost, views, signups), check the search terms report, add negatives. Pause the campaign the day clicks hit 200 or cost hits the cap.                                                                                         | 10 to 15 min a day                       |
| 10  | With the main session: pick the city or region, review the shop list (15 to 25), approve the note text.                                                                                                                                                               | 30 min                                   |
| 11  | Send notes to shops by hand, or visit in person.                                                                                                                                                                                                                      | 2 to 3 hours for 15 to 25 shops          |
| 12  | Read the result once (section 4), write it into the brief's Results section, update `docs/metrics.md`, and decide: build, drop or retest.                                                                                                                             | 45 min                                   |

Total hands-on time: about 7 to 8 hours of setup and notes, plus 10 to 15 minutes a day while ads run (3 to 5 hours
over 20 days).
