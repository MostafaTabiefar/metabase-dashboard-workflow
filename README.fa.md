<div dir="rtl">

<div align="center">

# ورک‌فلوی امن ساخت داشبورد Metabase با هوش مصنوعی

**داشبوردهای Metabase را با یک پرامپت و هر ایجنت هوش مصنوعی بسازید یا تغییر دهید، بدون ریسک: مدل یک spec کوتاه می‌نویسد، همه‌ی کوئری‌ها با چند حالت فیلتر اجرا می‌شوند، یک داشبورد `[PREVIEW]` ساخته می‌شود و تا یک انسان تأییدش نکند، چیزی روی داشبورد اصلی نمی‌رود.**

[![Metabase](https://img.shields.io/badge/Metabase-66%2B-509EE3?logo=metabase&logoColor=white)](https://www.metabase.com/docs/latest/api)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B%2C%20no%20dependencies-5FA04E?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-official%20Metabase%20server-6E56CF)](docs/mcp-and-cli.md)
[![Tests](https://img.shields.io/badge/tests-25%20passing-2EA44F)](tests/workflow.test.mjs)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

[English](README.md) · **فارسی**

<img src="assets/preview.png" alt="داشبورد پیش‌نمایش ساخته‌شده با ورک‌فلو روی Sample Database: چهار KPI، درآمد ماهانه با خط هدف، درآمد بر اساس دسته، سفارش‌ها بر اساس منبع مشتری، فروشنده‌های برتر و جدول محصولات" width="900">

</div>

---

## چرا این ورک‌فلو؟

Metabase حالا سرور MCP و CLI رسمی دارد و مدل هوش مصنوعی می‌تواند مستقیم سؤال و داشبورد بسازد. این سریع است، ولی داشبوردی که کل تیم هر روز می‌بیند دقیقاً همین‌طور خراب می‌شود: کوئری‌ای که با یک فیلتر خطا می‌دهد، نموداری که خالی نمایش داده می‌شود چون تنظیماتش اسم ستون اشتباه را دارد، یا تغییر همکاری که بی‌صدا پاک می‌شود. این ریپو مرحله‌های جاافتاده بین «مدل نوشت» و «لایو شد» را اضافه می‌کند:

<div dir="ltr">

```
request ─► schema ─► spec ─► lint ─► prepare ─► check ──────────────► stage [PREVIEW] ─► human review ─► promote --approved
```

</div>

## امکانات

- **Spec داشبورد:** یک فایل JSON کوتاه شامل فیلترها، تب‌ها و کارت‌ها با SQL، نوع نمودار، تنظیمات و جای کارت روی گرید ([docs/spec.md](docs/spec.md)).
- **Lint آفلاین:** گرید ۲۴ستونی، هم‌پوشانی کارت‌ها، نوع نمودار ناشناخته، `{{tag}}` بدون تعریف، field filter بعد از عملگر یا روی جدولِ alias‌دار، و فیلتری که به هیچ کارتی وصل نیست.
- **چک کوئری‌ها:** هر کارت با هر case اجرا می‌شود (پیش‌فرض، دوره‌ی بسته، فیلتر محدود، دوره‌ی خالی). فقط تعداد ردیف و زمان گزارش می‌شود، نه مقدار داده‌ها. اگر تنظیمات نمودار به ستونی اشاره کند که کوئری برنمی‌گرداند، چک رد می‌شود.
- **داشبورد Preview:** هر کارت کپی جداگانه دارد، پس داشبورد لایو و سؤال‌هایش تا تأیید دست نمی‌خورند.
- **کنترل‌ها:** اگر داشبورد لایو یا Preview تغییر کرده باشد، یا کارتی که تغییر کرده در داشبوردهای دیگر هم استفاده شده باشد، `promote` اجرا نمی‌شود. قبل از ذخیره بک‌آپ گرفته می‌شود و Revision History خودِ Metabase هم پشتیبان دوم است.
- **MCP و CLI رسمی:** راه‌اندازی تست‌شده‌ی سرور MCP خودِ Metabase با دسترسی فقط‌خواندنی، و `mb` CLI برای کاوش ([docs/mcp-and-cli.md](docs/mcp-and-cli.md)).
- **همه‌ی ابزارهای AI:** یک `AGENTS.md` برای Claude Code، Codex، Gemini CLI، Cursor و Copilot، به‌علاوه‌ی فایل تک‌فایلی برای ChatGPT و Claude.ai.

## شروع سریع

<div dir="ltr">

```bash
node tools/workflow.mjs lint examples/orders.spec.json
node tools/workflow.mjs prepare examples/orders.spec.json "Orders overview"
node tools/workflow.mjs check --offline
node --test tests/*.test.mjs
```

</div>

فقط **Node.js 22+** لازم است و هیچ پکیجی نصب نمی‌شود.

## اتصال به Metabase: از پرامپت تا Preview

<div dir="ltr">

```bash
cp .env.example .env                                      # MB_URL, MB_API_KEY
node tools/workflow.mjs schema "Sample Database" ORDERS,PRODUCTS
node tools/workflow.mjs lint work/orders.spec.json
node tools/workflow.mjs prepare work/orders.spec.json "Orders overview"
node tools/workflow.mjs check --cases examples/cases.example.json
node tools/workflow.mjs stage
node tools/workflow.mjs promote --approved
```

</div>

برای امتحان از **Sample Database** که همراه هر Metabase نصب می‌شود استفاده کنید. فایل `examples/orders.spec.json` یک داشبورد کوچک برای شروع است. تصویر بالای صفحه داشبورد دموی ریپوی metabase-design-kit است که با همین ورک‌فلو بررسی (۹ کارت × ۴ حالت فیلتر) و stage شده است. آن ریپو رنگ‌ها، رسپی کارت‌ها و چیدمان ۲۴ ستونی را فراهم می‌کند و builder آن spec را برای این ورک‌فلو می‌سازد.

نمونه‌ی پرامپت برای Claude Code یا Codex در همین پوشه:

<div dir="ltr">

```text
Build a Metabase dashboard for the sales team in the "Sample Database": orders, revenue and average
order value as KPIs, revenue by month and orders by category, with order date and category filters.
Check it with four cases and stage a preview. Stop there and send me the link.
```

</div>

پرامپت را فارسی هم می‌توانید بنویسید. ایجنت به زبان شما جواب می‌دهد.

## اتصال مدل از طریق MCP

<div dir="ltr">

```bash
claude mcp add --transport http metabase https://metabase.example.com/api/metabase-mcp
```

</div>

بعد در Claude Code دستور `/mcp` را بزنید و Authenticate کنید. **در صفحه‌ی تأیید Metabase تیک سه دسترسی نوشتن را بردارید:** ساخت و ویرایش محتوا، اجرای SQL خام، و ارسال زمان‌بندی‌شده. با این کار خود Metabase هر ابزار نوشتن را رد می‌کند. فایل `.claude/settings.json` این ریپو هم ابزارهای نوشتن را در Claude Code می‌بندد. هر نوشتنی از مسیر `tools/workflow.mjs` و بعد از تأیید شما انجام می‌شود.

## قوانینی که کار را امن نگه می‌دارند

- هیچ‌چیز مستقیم روی Metabase نوشته نمی‌شود: spec، چک، Preview، تأیید و بعد Promote.
- کوئری‌ها با بیش از یک حالت فیلتر چک می‌شوند. خیلی از باگ‌ها فقط با فیلتر یا روی دوره‌ی خالی پیدا می‌شوند.
- API Key فقط در `.env` نگه داشته می‌شود. پوشه‌های `work/` و `backups/` داده‌ی واقعی دارند و در git نیستند.

## مجوز

[MIT](LICENSE)

</div>
