from __future__ import annotations

"""
BOSS zhipin job search & filter
2025 DOM: ul.rec-job-list > div.card-area > div.job-card-wrap > li (job card)
  Inside each li:
    a.job-name (title + href to detail)
    .job-salary
    .tag-list li (experience, education tags)
    .boss-name (company)
    .company-location
Strategy: find all a.job-name, walk up to parent li for full card context
"""
import time
import random
import re
import json
import unicodedata
from urllib.parse import quote
from anti_detect import random_delay, random_scroll
from candidate_profile import load_delivery_profile


_BOSS_DIGIT_MAP = str.maketrans({
    "\ue031": "0",
    "\ue032": "1",
    "\ue033": "2",
    "\ue034": "3",
    "\ue035": "4",
    "\ue036": "5",
    "\ue037": "6",
    "\ue038": "7",
    "\ue039": "8",
    "\ue03a": "9",
})


def normalize_salary_text(text: str) -> str:
    return (text or "").translate(_BOSS_DIGIT_MAP)


def parse_salary_range_k(text: str) -> tuple[int, int] | None:
    sal = normalize_salary_text(text)
    m = re.search(r'(\d+)\s*[-~]\s*(\d+)\s*K', sal, re.IGNORECASE)
    if not m:
        return None
    return int(m.group(1)), int(m.group(2))


def compact_match_text(text: str) -> str:
    normalized = unicodedata.normalize("NFKC", str(text or "")).lower()
    return re.sub(r"[\s/、,，|（）()_\-]+", "", normalized)


def parse_company_size_range(text: str) -> tuple[int, int] | None:
    normalized = unicodedata.normalize("NFKC", str(text or ""))
    m = re.search(r"(\d+)\s*-\s*(\d+)\s*人", normalized)
    if m:
        return int(m.group(1)), int(m.group(2))
    m = re.search(r"(\d+)\s*人以上", normalized)
    if m:
        value = int(m.group(1))
        return value, 10**9
    return None


def match_company_preferences(job: dict, preferences: list[str]) -> tuple[bool, str]:
    if not preferences:
        return True, ""
    haystack = " ".join([
        str(job.get("title") or ""),
        str(job.get("company") or ""),
        str(job.get("location") or ""),
        str(job.get("salary") or ""),
        str(job.get("info") or ""),
        " ".join(job.get("tags") or []),
        " ".join(job.get("company_tags") or []),
        str(job.get("company_size") or ""),
        str(job.get("company_intro") or ""),
        str(job.get("company_benefits") or ""),
        str(job.get("jd") or ""),
    ]).lower()
    size_range = parse_company_size_range(
        job.get("company_size")
        or job.get("company_intro")
        or job.get("company_benefits")
        or ""
    )
    for pref in preferences:
        text = str(pref or "").strip().lower()
        if not text:
            continue
        if "双休" in text and "双休" not in haystack and "周末双休" not in haystack:
            return False, f"未命中双休: {pref}"
        if "不加班" in text and "不加班" not in haystack:
            return False, f"未命中不加班: {pref}"
        if "带薪年假" in text and "带薪年假" not in haystack:
            return False, f"未命中带薪年假: {pref}"
        if "大小周" in text and "大小周" not in haystack:
            return False, f"未命中大小周: {pref}"
        if "不接受外包" in text and ("外包" in haystack or "驻场" in haystack):
            return False, f"命中外包/驻场: {pref}"
        if "外包" in text and "不接受" not in text and "外包" not in haystack:
            return False, f"未命中外包: {pref}"
        min_match = re.search(r"(?:人数|规模).{0,4}(?:大于|不少于|至少)\s*(\d+)", text)
        if min_match:
            required = int(min_match.group(1))
            if not size_range or size_range[1] < required:
                return False, f"公司人数不足: {pref}"
        max_match = re.search(r"(?:人数|规模).{0,4}(?:小于|不超过|最多)\s*(\d+)", text)
        if max_match:
            limit = int(max_match.group(1))
            if not size_range or size_range[0] > limit:
                return False, f"公司人数超限: {pref}"
    return True, ""


class JobSearcher:
    SEARCH_URL = "https://www.zhipin.com/web/geek/job?query={keyword}&city={city_code}"

    def __init__(self, page, config: dict):
        self.page = page
        self.config = config
        self.max_pages = config["limits"]["max_pages"]
        self.blacklist_companies = config.get("blacklist", {}).get("companies", [])
        self.blacklist_titles = config.get("blacklist", {}).get("title_keywords", [])
        self.salary_min_k = config.get("search", {}).get("salary_min_k", 0)
        self.salary_max_min_k = config.get("search", {}).get("salary_max_min_k", 0)
        self.salary_target_min_k = config.get("search", {}).get("salary_target_min_k", 0)
        self.salary_target_max_k = config.get("search", {}).get("salary_target_max_k", 0)
        self.city_code = str(config.get("search", {}).get("city_code") or "101280600")
        self.district = str(config.get("search", {}).get("district") or "").strip()
        self.list_match_min_score = int(config.get("match", {}).get("list_min_score", 45))
        self.profile = config.get("profile") or load_delivery_profile()
        self.company_preferences = config.get("preferences", {}).get("company_preferences") or []
        self.direction_hints = self._build_direction_hints()

    def _profile_list(self, key: str) -> list[str]:
        value = self.profile.get(key)
        if isinstance(value, str):
            try:
                value = json.loads(value)
            except Exception:
                value = [value]
        if not isinstance(value, list):
            return []
        return [str(item).strip().lower() for item in value if str(item).strip()]

    def _build_direction_hints(self) -> tuple[str, ...]:
        hints: list[str] = []
        target_titles = self._profile_list("target_titles")
        skills = self._profile_list("skills")
        for item in target_titles + skills:
            hints.append(compact_match_text(item))
            hints.extend(token for token in re.split(r"[\s/、,，|]+", item) if len(token) >= 2)
        title_blob = " ".join(target_titles)
        skill_blob = " ".join(skills)
        blob = " ".join(hints)
        if re.search(r"java|后端|spring|服务端", blob):
            hints.extend(["java", "后端", "服务端", "spring", "spring boot", "spring cloud", "微服务"])
        profile_is_testing = bool(re.search(r"测试|qa|质量|selenium|pytest|postman|jmeter|requests|自动化", f"{title_blob} {skill_blob}"))
        if profile_is_testing:
            hints.extend([
                "测试", "测开", "qa", "quality", "自动化", "接口", "性能",
                "jmeter", "selenium", "requests", "postman", "质量",
                "测试负责人", "测试组长",
            ])
        if re.search(r"ai|大模型|agent|智能体", blob):
            hints.extend(["ai", "大模型", "agent", "智能体"])
        if not hints:
            hints = [
                "测试", "测开", "qa", "quality", "自动化", "接口", "性能",
                "jmeter", "selenium", "requests", "postman", "质量",
                "测试负责人", "测试组长", "agent", "智能体", "ai", "大模型",
                "金融", "银行", "数据迁移",
            ]
        return tuple(dict.fromkeys(hints))

    def search(self, keyword: str) -> list:
        jobs = []
        url = self.SEARCH_URL.format(keyword=quote(keyword), city_code=quote(self.city_code))
        self.page.get(url)
        random_delay(1.5, 3)

        for page_num in range(1, self.max_pages + 1):
            print(f"  Page {page_num}...", flush=True)

            page_jobs = self._parse_job_list()
            if not page_jobs:
                print(f"  Page {page_num} empty, stop.", flush=True)
                break

            filtered = [j for j in page_jobs if self._filter_job(j)]
            jobs.extend(filtered)
            print(f"    Found {len(page_jobs)}, after filter {len(filtered)}", flush=True)

            if not self._next_page():
                break

            random_delay()
            random_scroll(self.page)

        return jobs

    def _parse_job_list(self) -> list:
        jobs = []
        try:
            # Find all job-name elements (a tags with job title + URL)
            # 加超时，避免冷门关键词列表加载卡死
            name_els = self.page.eles(".job-name", timeout=8)
            if not name_els:
                return jobs

            for name_el in name_els:
                try:
                    job = self._extract_from_name_el(name_el)
                    if job:
                        jobs.append(job)
                except Exception:
                    continue
        except Exception as e:
            print(f"    Parse error: {e}", flush=True)

        return jobs

    def _extract_from_name_el(self, name_el) -> dict:
        """Extract job info starting from the .job-name element"""
        try:
            title = name_el.text.strip()
            href = name_el.attr("href") or ""
            if href and not href.startswith("http"):
                href = "https://www.zhipin.com" + href

            if not title or not href:
                return None

            # Walk up to find the card container (li tag)
            card = name_el
            for _ in range(6):
                card = card.parent()
                if card.tag == "li":
                    break

            # Extract other fields from the card
            salary = ""
            salary_el = card.ele(".job-salary", timeout=0.2)
            if salary_el:
                salary = normalize_salary_text(salary_el.text.strip())

            company = ""
            company_el = card.ele(".boss-name", timeout=0.2)
            if not company_el:
                company_el = card.ele(".company-name", timeout=0.2)
            if company_el:
                company = company_el.text.strip()

            location = ""
            loc_el = card.ele(".company-location", timeout=0.2)
            if loc_el:
                location = loc_el.text.strip()

            # Tags
            tags = []
            tag_list = card.ele(".tag-list", timeout=0.2)
            tag_lis = card.eles(".tag-list li", timeout=0.2) if tag_list else []
            if not tag_lis:
                # DrissionPage may not support chained selector, try another way
                if tag_list:
                    tag_lis = tag_list.eles("tag:li", timeout=0.2)
            for tl in tag_lis:
                tags.append(tl.text.strip())

            company_tags = []
            for sel in [".company-tag-list li", ".company-info-tag li", ".job-card-footer li"]:
                try:
                    for tag_el in card.eles(sel, timeout=0.2):
                        text = (tag_el.text or "").strip()
                        if text and text not in company_tags:
                            company_tags.append(text)
                except Exception:
                    continue

            company_size = next((tag for tag in company_tags if "人" in tag), "")

            return {
                "title": title,
                "salary": salary,
                "company": company,
                "url": href,
                "location": location,
                "tags": tags,
                "company_tags": company_tags,
                "company_size": company_size,
                "info": " ".join(tags) + " " + location,
            }
        except:
            return None

    def _match_company_preferences(self, job: dict) -> bool:
        ok, _reason = match_company_preferences(job, self.company_preferences)
        return ok

    def _filter_job(self, job: dict) -> bool:
        for bc in self.blacklist_companies:
            if bc and bc in job.get("company", ""):
                return False

        title = job.get("title", "")
        for bk in self.blacklist_titles:
            if bk and bk.lower() in title.lower():
                return False

        if self.district:
            location_text = job.get("location", "") or job.get("info", "")
            if self.district not in location_text:
                print(f"    ⊘ 区域不匹配跳过: {job.get('company','')} {title} {location_text}", flush=True)
                return False

        if not self._match_company_preferences(job):
            print(f"    ⊘ 其他要求不匹配跳过: {job.get('company','')} {title}", flush=True)
            return False

        title_l = compact_match_text(title)
        info_l = compact_match_text(job.get("info", ""))
        direction_text = f"{title_l} {info_l}"
        if not any(hint in direction_text for hint in self.direction_hints):
            print(f"    ⊘ 方向不匹配跳过: {job.get('company','')} {title}", flush=True)
            return False

        profile_titles = " ".join(self._profile_list("target_titles"))
        profile_skills = " ".join(self._profile_list("skills"))
        profile_is_testing = bool(re.search(r"测试|qa|质量|selenium|pytest|postman|jmeter|requests|自动化", f"{profile_titles} {profile_skills}", re.I))
        title_is_testing = bool(re.search(r"测试|测开|qa|quality|质量", title, re.I))
        if title_is_testing and not profile_is_testing:
            print(f"    ⊘ 测试岗位不匹配当前画像跳过: {job.get('company','')} {title}", flush=True)
            return False
        dev_pattern = r"java|后端|服务端|算法|前端|golang|go开发"
        if not title_is_testing:
            dev_pattern = rf"{dev_pattern}|c\\+\\+"
        title_is_dev = bool(re.search(dev_pattern, title, re.I))
        profile_is_dev = bool(re.search(r"java|后端|服务端|spring|微服务|golang|go开发|c\\+\\+", f"{profile_titles} {profile_skills}", re.I))
        if title_is_dev and not profile_is_dev:
            print(f"    ⊘ 开发岗位不匹配当前画像跳过: {job.get('company','')} {title}", flush=True)
            return False

        try:
            from jd_matcher import score_job

            score, reasons, hard_skip = score_job(
                {
                    "title": title,
                    "jd": job.get("info", ""),
                    "salary": job.get("salary", ""),
                    "profile": self.profile,
                },
                self.profile,
            )
            if hard_skip or score < self.list_match_min_score:
                reason = " | ".join(reasons) if reasons else f"score={score}<{self.list_match_min_score}"
                print(f"    ⊘ 画像匹配不通过跳过: {job.get('company','')} {title} {reason[:80]}", flush=True)
                return False
        except Exception as exc:
            print(f"    ⚠ 列表匹配预判失败，继续保守放行: {exc}", flush=True)

        # 过滤无效URL
        url = job.get("url", "")
        if not url or "zhipin.com" not in url:
            return False

        # 薪资过滤：salary 形如 "15-25K" / "15-30K·13薪" / "面议"。
        # BOSS 会把数字渲染成私有字符，前面已 normalize 成普通数字。
        sal = job.get("salary", "") or ""
        salary_range = parse_salary_range_k(sal)
        if salary_range:
            job_min, job_max = salary_range
            job["salary_min_k"] = job_min
            job["salary_max_k"] = job_max
            if self.salary_max_min_k > 0 and job_max < self.salary_max_min_k:
                print(f"    ⊘ 薪资上限不超过20K跳过: {job.get('company','')} {title} {sal}", flush=True)
                return False
            if self.salary_min_k > 0 and job_min < self.salary_min_k:
                print(f"    ⊘ 薪资低于{self.salary_min_k}K跳过: {job.get('company','')} {title} {sal}", flush=True)
                return False
            if self.salary_target_min_k > 0:
                # Treat the expected salary as a floor, not a single exact point.
                # A 20K expectation should still allow 25-50K and 18-25K roles.
                if job_max < self.salary_target_min_k:
                    print(
                        f"    ⊘ 薪资最高不到{self.salary_target_min_k}K跳过: "
                        f"{job.get('company','')} {title} {sal}",
                        flush=True,
                    )
                    return False
        elif self.salary_max_min_k > 0 or self.salary_min_k > 0:
            print(f"    ⊘ 薪资无法确认跳过: {job.get('company','')} {title} {sal}", flush=True)
            return False

        return True

    def _next_page(self) -> bool:
        try:
            next_btn = self.page.ele("a.ui-icon-arrow-right", timeout=0.5)
            if not next_btn:
                all_a = self.page.eles(".options-pages a", timeout=0.5)
                for a in all_a:
                    if ">" in a.text or "下" in a.text:
                        next_btn = a
                        break

            if next_btn:
                cls = next_btn.attr("class") or ""
                if "disabled" in cls:
                    return False
                next_btn.click()
                random_delay(1, 2)
                return True
        except:
            pass
        return False
