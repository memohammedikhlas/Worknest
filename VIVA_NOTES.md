# Viva ke liye short notes

## Ek line mein project
Daily-wage workers aur employers ko jodne wala portal: skill + distance + rating + availability + wage ke hisaab se best worker ka score banata hai, aur kaam poora hone tak live track karta hai.

## Problem aur solution
* Problem: workers ko kaam labour chowk par milta hai, employers ke paas bharose ka tareeka nahi, koi record ya rating nahi.
* Solution: profile + verification + match score + live tracking + ratings.

## Architecture (3 parts)
1. **Frontend** (HTML/CSS/JS, Netlify) — 3 bhasha, mobile-first.
2. **Backend** (Node + Express, Render) — REST API, JWT login, Socket.io live updates.
3. **Database** (MongoDB Atlas) — 10 collections: users, workerprofiles, jobs, bookings, jobclaims, reviews, notifications, images, idverifications, payments.
4. **Services:** Cloudinary (photos), Razorpay (online payment).

## Match score (zaroor yaad rakho)
`Skill 40 + Distance 25 + Available 15 + Rating 10 + Wage fit 10 = 100`
Distance Haversine formula se nikalte hain; 10 km se door ho to 0 marks. Naye worker ko rating mein 5 milte hain taaki dabe nahi.

## Job ka safar (status)
`pending → accepted → on_the_way → arrived → completed`  (ya rejected / cancelled)
Worker 150 meter ke andar aaye to "arrived" apne aap ho jata hai.

## Aam sawal aur jawab
* **Live location kaise?** Worker ka browser GPS leke har 3 second mein server ko bhejta hai; server Socket.io se employer ke page par turant push karta hai. Socket toote to page 8 second mein khud refresh hota hai.
* **Do worker ek saath accept kar de to?** `jobclaims` collection mein job par unique index hai, isliye database sirf ek ko jeetne deta hai. Test se verify kiya hai.
* **Password kaise safe?** bcrypt se hash; plain text kahin save nahi. Login JWT token se.
* **Doosre ka data kaun dekh sakta hai?** Har route par role check hota hai (worker, employer, admin). Employer ko worker ka phone number tabhi dikhta hai jab offer accept ho.
* **OTP kyun nahi?** SMS service paid hoti hai. Future scope mein add ho sakta hai.
* **Fake ratings?** Sirf us employer ko rating dene ka haq hai jiski job complete hui, aur ek job par ek hi rating.
* **Testing?** 319 automatic checks (login, jobs, matching, race conditions, live tracking, admin, photos, ID check, payments, Cloudinary aur Razorpay ke pretend servers ke saath) aur ek asli browser test.

## ID verification: kis basis par?
* Aadhaar ko khud online verify karna licensed agencies ka kaam hai, isliye **manual admin check** rakha: ID ki photo + selfie dekhkar naam milana, photo saaf aur edit na ho, ID expire na ho, selfie ka chehra ID se mile.
* **Privacy:** poora ID number kahin save nahi hota (sirf aakhri 4 akshar aur ek keyed hash, taaki ek ID do account par na chale). Photos private (signed link) hoti hain aur **decision ke baad delete**. Worker ki consent li jaati hai.
* Teen badge: **Basic** (phone registered) → **Verified** (admin ne ID check ki) → **Trusted** (verified + 5 kaam + 3 ratings, average 4+).
* Production mein agar zaroorat ho to DigiLocker ya paid verification APIs (Digio, Signzy, Setu) jud sakte hain.

## Payment ka flow
* **Cash/UPI:** employer "paid" darj karta hai (UPI reference ke saath), worker "mil gaya" confirm karta hai ya "nahi mila" bolkar dispute karta hai. Admin dispute nipatata hai. Paisa WorkNest se nahi guzarta.
* **Online (Razorpay):** server order banata hai → customer Razorpay window mein paise deta hai → server **signature (HMAC-SHA256) check** karta hai tabhi payment darj hoti hai. Browser band ho jaye to **webhook** payment darj kar deta hai. Paisa WorkNest ke account mein aata hai aur admin worker ko bhejta hai (payout), jo track hota hai.
* Test mode mein nakli paisa. Sabhi secrets sirf server par rehte hain.

## Future scope
OTP login, automatic worker payout (RazorpayX), PWA aur Android app, worker ko kaam ka reminder (SMS/WhatsApp), complaint system, worker ka photo aur ID verification.
