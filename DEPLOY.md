# WorkNest ko internet par live karna (step by step)

Total 4 hisse: **1) Database (Atlas) → 2) Code GitHub par → 3) Backend (Render) → 4) Website (Netlify)**.
Sab free plan par ho jata hai. Ek hisse khatam hone par hi agla shuru karo.

---
## 1. Database: MongoDB Atlas
1. https://www.mongodb.com/cloud/atlas par account banao (Google se login chalega).
2. **Create** > **M0 (Free)** cluster chuno. Provider AWS, region **Mumbai (ap-south-1)** rakho. Create.
3. **Database Access** > **Add New Database User**: username `worknest`, ek password banao (copy karke rakh lo), **Read and write to any database** chuno. Add User.
4. **Network Access** > **Add IP Address** > **Allow access from anywhere** (0.0.0.0/0) > Confirm. (Render ka IP badalta rehta hai, isliye ye zaroori hai.)
5. **Database** > apne cluster par **Connect** > **Drivers**. Wahan ek link dikhegi, aisi:
   `mongodb+srv://worknest:<password>@cluster0.abcde.mongodb.net/?retryWrites=true&w=majority`
6. Is link ko aise badlo: `<password>` ki jagah apna password, aur `mongodb.net/` ke **baad** `worknest` likho:
   `mongodb+srv://worknest:APNAPASSWORD@cluster0.abcde.mongodb.net/worknest?retryWrites=true&w=majority`
   Ye tumhara **MONGODB_URI** hai. Isse kisi ko mat dena.
   (Password mein `@` ya `#` ho to error aayega. Simple letters aur numbers wala password rakho.)

## 2. Code GitHub par daalna
Git ek tool hai jo code ka record rakhta hai; GitHub us record ko internet par rakhta hai. Render aur Netlify wahin se code uthate hain.
1. https://git-scm.com se **Git** install karo. https://github.com par free account banao.
2. GitHub par **New repository**: naam `worknest`, **Private** chuno, **Create repository**.
3. VS Code mein poora `worknest` folder kholo. **Terminal > New Terminal**, phir ek-ek line chalao:
   ```
   git init
   git add .
   git commit -m "WorkNest first version"
   git branch -M main
   git remote add origin https://github.com/TUMHARA_USERNAME/worknest.git
   git push -u origin main
   ```
   Pehli baar GitHub login window khulegi, login kar do.
4. GitHub page refresh karo. `backend` aur `frontend` folder dikhne chahiye.
   **Zaroori:** `.env` file upload nahi honi chahiye. (`.gitignore` use rok deti hai. GitHub par `backend/.env` na dikhe to sahi hai.)

## 3. Backend: Render
1. https://render.com par GitHub se login karo.
2. **New +** > **Web Service** > apna `worknest` repo chuno (Connect).
3. Ye fields bharo:
   * **Name:** `worknest-api`
   * **Root Directory:** `backend`
   * **Runtime:** Node
   * **Build Command:** `npm install`
   * **Start Command:** `node server.js`
   * **Instance Type:** Free
4. **Environment Variables** (Add Environment Variable):
   | Key | Value |
   |---|---|
   | `MONGODB_URI` | hisse 1 wala link |
   | `JWT_SECRET` | koi bhi 40+ akshar ka random text |
   | `CLIENT_ORIGIN` | abhi `*` likho (Netlify ke baad badlenge) |
   | `NODE_VERSION` | `20` |
   | `ID_HASH_SECRET` | koi bhi lamba random text (ek baar daalo, phir kabhi mat badlo) |
5. **Create Web Service**. 3 se 5 minute mein **Live** dikhega. Upar ek address hoga, jaise `https://worknest-api.onrender.com`.
6. Us address ko browser mein kholo. `{"status":"ok", ...}` dikhe to backend chal raha hai.

**Admin aur demo data banana** (apne computer se, ek hi baar):
1. `backend/.env` banao (`.env.example` copy karke), usme `MONGODB_URI` wahi Atlas wala daalo, `ADMIN_PHONE` aur `ADMIN_PASSWORD` apne rakho.
2. Terminal mein:
   ```
   cd backend
   npm install
   npm run seed:admin
   npm run seed:demo
   ```
   Ab live database mein admin aur sample workers, employers aur jobs ban gaye.

## 4. Website: Netlify
1. `frontend/js/config.js` kholo aur `API_URL` ko Render ka address do (end mein `/` nahi):
   ```js
   window.APP_CONFIG = { APP_NAME: 'WorkNest', API_URL: 'https://worknest-api.onrender.com' };
   ```
2. Terminal mein: `git add .` , `git commit -m "live api address"` , `git push`
3. https://app.netlify.com par login > **Add new site** > **Import an existing project** > GitHub > `worknest` repo.
   * **Build command:** khali chhodo
   * **Publish directory:** `frontend`  (repo mein `netlify.toml` ye khud bata deti hai)
4. **Deploy**. 1 minute mein address milega, jaise `https://worknest-demo.netlify.app`. (Site settings mein naam badal sakte ho.)
5. **Wapas Render par jao:** Environment mein `CLIENT_ORIGIN` ko Netlify address karo, end mein `/` ke bina:
   `https://worknest-demo.netlify.app`   → Save. Render khud dobara chalega.
6. Netlify wala address kholo. Register karo, login karo, ho gaya.

## 5. Photos: Cloudinary (free)
Profile photos, job photos, ID photos and selfies are kept on Cloudinary. ID photos and selfies are **private** (only signed links work) and are **deleted** after the admin decides.
1. https://cloudinary.com par free account banao.
2. **Dashboard** par "Cloud name", "API Key" aur "API Secret" dikhte hain (ya "API Environment variable" mein poori line).
3. **Render** > apni service > **Environment** mein ye 3 variables daalo:
   | Key | Value |
   |---|---|
   | `CLOUDINARY_CLOUD_NAME` | Cloud name |
   | `CLOUDINARY_API_KEY` | API Key |
   | `CLOUDINARY_API_SECRET` | API Secret |
4. Save karo. Render dobara chalega. **Logs** mein ye line dikhni chahiye: `API running on port ... (photos: Cloudinary, ...)`. Agar `photos: database` dikhe to variables galat likhe hain.
5. Test: worker se profile photo daalo, phir Cloudinary > **Media Library** mein `worknest/avatar` folder mein photo dikhegi. ID verify karoge to `worknest/id_doc` mein dikhegi aur admin ke decision ke baad apne aap hat jayegi.
6. Pehle se database mein jo photos hain (Cloudinary lagane se pehle ki), wo database mein hi rehti hain aur dikhti rahengi.

## 6. Online payment: Razorpay (TEST mode)
Test mode mein asli paisa nahi katta. Pehle isi mein poora flow check karo.
1. https://razorpay.com par account banao. Dashboard ke upar **Test Mode** chalu rakho.
2. **Account & Settings > API Keys > Generate Test Key**. `Key Id` (rzp_test_...) aur `Key Secret` copy karo.
3. **Render** mein ye variables daalo: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`.
4. **Webhook** (browser band ho jaye tab bhi payment darj ho, isliye zaroori hai): Razorpay > **Account & Settings > Webhooks > Add New Webhook**
   * **URL:** `https://worknest-api.onrender.com/api/payments/razorpay/webhook` (apna Render address)
   * **Secret:** koi bhi lamba text (jaise 20 akshar). Wahi text Render mein `RAZORPAY_WEBHOOK_SECRET` mein daalo.
   * **Active events:** `payment.captured` aur `order.paid` chuno. Save.
5. Render ke **Logs** mein `online payment: Razorpay` dikhna chahiye. Website par employer ko completed job par **Pay online** button dikhega.
6. Test payment: Razorpay ke test card (jaise `4111 1111 1111 1111`, koi bhi future date, koi bhi CVV) ya test UPI `success@razorpay` se.
7. **Paisa kahan jata hai:** online payment WorkNest ke Razorpay account mein aata hai. Worker ko wo paisa **admin bhejta hai** (admin panel > Payments > "Online, payout waiting" > worker ki UPI par bhejkar reference likho > **Mark paid out**). Tab tak worker ke dashboard par wo "Waiting for payment" mein rehta hai.
8. **Live (asli paisa) karne se pehle:** Razorpay mein KYC poora karo, Live keys banao aur Render mein `rzp_live_` wali keys daalo. Dusron ka paisa sambhalna kaanooni zimmedari hai, isliye college demo ke liye Test mode hi theek hai.

## 7. Live test checklist
- [ ] Netlify site khulti hai, bhasha EN / हि / ಕನ್ badalti hai
- [ ] Worker register + profile + **Update my location** (phone par HTTPS ki wajah se asli GPS chalega) + Available ON
- [ ] Employer login `9200000001` / `demo1234` > job post > Find workers > Hire
- [ ] Worker Accept > Start journey > employer ke phone par live dot
- [ ] Job complete > rating > admin ke reports mein number badhna
- [ ] Profile photo upload hoti hai aur Cloudinary Media Library mein dikhti hai
- [ ] Worker **Verify my ID** bhejta hai > admin **ID checks** mein photo dekhkar approve karta hai > worker ko Verified badge milta hai
- [ ] Completed job par Cash se "Mark as paid" > worker "I received it"
- [ ] **Pay online** (test card) > admin **Payments** mein payout > worker ke dashboard par "Money received" badhta hai

## Dhyan rakho
* **Render free plan 15 minute ke baad so jata hai.** Pehli request mein 30 se 60 second lagte hain. **Viva se 5 minute pehle** backend ka address ek baar kholkar jaga do.
* Netlify par CORS error aaye to `CLIENT_ORIGIN` check karo: bilkul wahi address, `https://` ke saath, end mein `/` nahi.
* Code badalne par: `git add .` > `git commit -m "..."` > `git push`. Render aur Netlify khud naya version daal dete hain.
* Apna domain (GoDaddy): Netlify > **Domain management** > **Add a domain**, phir Netlify jo DNS records bataye wo GoDaddy ke DNS mein daalo. HTTPS Netlify khud laga deta hai. Phir Render mein `CLIENT_ORIGIN` ko naye domain par badlo.
* `.env` aur Atlas password kabhi GitHub par mat daalo.
