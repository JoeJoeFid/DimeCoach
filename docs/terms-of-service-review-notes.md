# Terms of Service and Privacy Policy: notes for review

These notes go with `server/legal/terms-of-service.md` and `server/legal/privacy-policy.md`. They are for you, not for publishing. Nothing in the app reads this file.

Both documents were written from scratch for Dime Coach. Hudl's terms were used only as a guide to which topics a sports-team product needs to cover. None of Hudl's wording was copied.

**These are drafts, not legal advice.** Have a lawyer read both before they are posted.

## What was filled in (December 2, 2026)

| Item | Value used |
|---|---|
| Effective date | December 2, 2026 (the day it was deployed) |
| Operator | Not named: "the operator of Dime Coach" |
| Contact email | contact@dimecoach.com |
| Postal address | None published |
| Price today | Free of charge |
| Notice before a change that costs money | 30 days |
| Liability cap floor | US$100 |
| Informal resolution period | 60 days |
| Governing law | State of Iowa |
| Where disputes are heard | State or federal courts located in Iowa (no county named) |

There are no blanks left in either file, and both documents are posted by default once this version of the app is deployed.

## Callouts: read these before posting

### 1. No person or company is named as the operator

Both documents now say "the operator of Dime Coach" and sign off as "Dime Coach", with no individual or company named. Two things follow:

- **It does not remove personal liability.** With no company behind it, whoever runs Dime Coach is still personally the other party to the agreement, named or not.
- **It weakens the documents.** An agreement is easier to enforce, and reads as more trustworthy, when it says who it is with. Some privacy laws also expect the responsible party to be identified.

Treat this as a stopgap. The lasting answer is a company (for example an LLC) whose name goes in both files. That is a one-line edit in the opening and the Contact section of each.

### 2. The effective date

Both documents are dated December 2, 2026, the day they were deployed. Change "Last updated" in each file whenever the wording changes.

### 3. contact@dimecoach.com has to work before posting

Both documents send people there for questions, deletion requests, parents' requests about their children, and copyright complaints. Do not switch the terms on until that address receives mail and someone reads it.

### 4. No postal address is published

- **Copyright complaints (terms section 12):** the legal protection a service gets for acting on copyright complaints in the US normally depends on registering an agent with the US Copyright Office, and that registration asks for a physical address. Without it, section 12 still gives people a way to complain, but you may not have that protection.
- **Marketing email:** US law requires a postal address in promotional email. The emails Dime Coach sends today (invitations, reminders, resets, team messages) are not promotional, so this does not bite now. It would if you ever send newsletters or offers.
- A PO box or a registered agent's address is the usual answer for someone who does not want to publish a home address.

### 5. Children's information is the main legal risk

Dime Coach holds children's names, grades, parents' contact details, coach notes, ratings and video. The drafts handle this by: accounts for adults only, coaches and organizations responsible for having permission, parents able to ask for correction or removal, and no advertising or sale. Points a lawyer should check:

- **COPPA** (US law on children under 13). The position taken is that children do not have accounts and their information comes from adults. That holds only while players cannot sign in.
- **Schools.** If a school uses Dime Coach for its teams, student-records law (FERPA) and state student-privacy laws can apply, and schools often ask a vendor to sign their own data agreement. The drafts do not address schools specifically.
- **Video of minors.** Consent is placed on the coach. Some leagues and venues have their own filming rules.

### 6. Statements in the privacy policy that you should confirm are true

I wrote these from what the code does today. Check each one against how the live site is actually set up.

- **Service providers named:** Render (hosting and database), Cloudflare (file and video storage), Resend (email). If you add or change a provider, update section 5.5.
- **"Information is stored and processed in the United States."** Confirm the region of your Render service and the location of the Cloudflare storage bucket.
- **"We do not use advertising or analytics trackers" and "one cookie".** True of the code today. Adding any analytics tool later makes this false.
- **AI tools (section 6).** The policy says the Service does not send content to an AI provider unless a feature says so. The practice-plan import has a mode that hands a file to an AI program installed on the server. If that is enabled on the live site, this sentence needs changing to name the provider.
- **Backups (section 8)** says deleted information may remain "for a limited time". If you know how long your host keeps backups, state the number.
- **Sign-in records** include IP address and browser type, kept without a fixed time limit. The policy says so in general terms. Consider deciding on a limit.
- **"You may ask us for a copy" and deletion by email (section 10).** There is no export or delete-my-account button in the app. You would do these by hand when asked.
- **System administrators can open any account's content (section 5.4).** This is true today and is disclosed.

### 7. Iowa

- Iowa's consumer privacy law applies to businesses handling the personal data of 100,000 or more people (or 25,000 with data sales). Dime Coach is far below that, so it does not apply now.
- Iowa, like every state, has a data-breach notification law. Section 9 of the policy promises notice "as the law requires".
- Naming only "courts located in Iowa" with no county is workable. A lawyer may prefer a specific county for certainty.

### 8. Other states and countries

California requires a privacy policy to be posted conspicuously by any site collecting personal information from Californians; the app links it from every sign-up form and from the terms page. The policy says the Service is intended for people in the United States. If coaches in the EU or UK start using it, more is required.

## Decisions carried over from the first draft

1. **Minimum age is 18 to hold an account.**
2. **No mandatory arbitration or class-action waiver.** Informal resolution first, then Iowa courts. Ask your lawyer whether to add arbitration.
3. **Coaches are responsible for permission to hold player information and to film.**
4. **The team's owner controls the team's content,** and content shared with a team stays with it.
5. **"We do not sell your content or use it for advertising."** Keep only if you intend it to stay true.
6. **No training AI on the service's content.**
7. **Subscriptions** are written to hold while the app is free and still work if paid plans arrive.
8. **Account deletion is by email.**
9. **Storage:** not a backup service; long-unused content may be deleted after notice. The app does not do this today.

One addition since the first draft: the terms now have a section 20, "Privacy", pointing to the Privacy Policy at `/privacy`, and Contact has moved to section 21.

## How it works in the app

- **The words live in two files:** `server/legal/terms-of-service.md` and `server/legal/privacy-policy.md`. Edit them to change the wording, then commit and push; the app reads them each time it is asked, so no code changes are needed. They sit inside the `server` folder because only that folder and the built app are included when the site is deployed.
- **They are posted by default.** Once this version of the app is deployed, anyone can read them at `/terms` and `/privacy`, with no further step.
- **Every form that makes an account has two required boxes,** one for the Terms of Service and one for the Privacy Policy. Both must be ticked, and the server refuses an account request without both. That covers open sign-up, an administrator's invitation, a team or organization invitation (coaches and families), and making an account from a shared video link.
- **To put them away:** System admin, Access tab, "How people sign up" box, untick "Terms of Service and Privacy Policy". Nobody is then asked to agree, and only a system administrator can read them.
- **A blank stops them being shown.** If either file contains anything in double square brackets, both are treated as not posted until it is filled in.
- **What is recorded:** the date and time each person agreed to each document, and a short code identifying the exact wording, on their account.
- **People who already have accounts are not asked.** Asking them at next sign-in, or asking everyone again when the wording changes, would be a further piece of work.
- **Formatting the files understand:** `#`, `##` and `###` headings, `- ` lists, blank lines between paragraphs, and `**bold**`. Nothing else.
