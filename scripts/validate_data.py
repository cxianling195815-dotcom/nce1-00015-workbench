#!/usr/bin/env python3
"""Validate study-workbench stage JSON files against the data contract."""

from __future__ import annotations

import json
import sys
from pathlib import Path

REQUIRED_STAGE_KEYS = ("stageId", "title", "units")
REQUIRED_UNIT_KEYS = ("id", "title", "estimatedMinutes", "vocab", "grammarAnchors", "quizzes")
REQUIRED_VOCAB_KEYS = ("word", "phonetic", "pos", "meaning", "examTag")
REQUIRED_GRAMMAR_KEYS = ("point", "explanation", "exam00015Link")
REQUIRED_QUIZ_KEYS = ("id", "type", "stem", "options", "answerIndex", "hint", "analysis")
REQUIRED_ANALYSIS_KEYS = ("wrongReason", "examPoint", "extension")


def validate_stage_file(path: Path) -> list[str]:
    errors: list[str] = []
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        return [f"{path.name}: JSON 解析失败 -> {exc}"]

    if not isinstance(data, dict):
        return [f"{path.name}: 根节点必须是 JSON 对象"]

    for key in REQUIRED_STAGE_KEYS:
        if key not in data:
            errors.append(f"{path.name}: 缺少顶层字段 `{key}`")

    units = data.get("units")
    if not isinstance(units, list) or len(units) == 0:
        errors.append(f"{path.name}: `units` 必须是非空数组")
        return errors

    seen_unit_ids: set[str] = set()
    seen_quiz_ids: set[str] = set()

    for idx, unit in enumerate(units):
        prefix = f"{path.name} -> units[{idx}]"
        if not isinstance(unit, dict):
            errors.append(f"{prefix}: 单元必须是对象")
            continue

        for key in REQUIRED_UNIT_KEYS:
            if key not in unit:
                errors.append(f"{prefix}: 缺少字段 `{key}`")

        unit_id = unit.get("id")
        if not isinstance(unit_id, str) or not unit_id.strip():
            errors.append(f"{prefix}: `id` 必须是非空字符串")
        elif unit_id in seen_unit_ids:
            errors.append(f"{prefix}: 重复的单元 id `{unit_id}`")
        else:
            seen_unit_ids.add(unit_id)

        est = unit.get("estimatedMinutes")
        if not isinstance(est, (int, float)) or est <= 0:
            errors.append(f"{prefix} ({unit_id}): `estimatedMinutes` 必须是正数")

        vocab = unit.get("vocab", [])
        if not isinstance(vocab, list) or len(vocab) == 0:
            errors.append(f"{prefix} ({unit_id}): `vocab` 必须是非空数组")
        else:
            for v_idx, item in enumerate(vocab):
                if not isinstance(item, dict):
                    errors.append(f"{prefix} ({unit_id}) vocab[{v_idx}]: 必须是对象")
                    continue
                for k in REQUIRED_VOCAB_KEYS:
                    if not isinstance(item.get(k), str) or not item[k].strip():
                        errors.append(f"{prefix} ({unit_id}) vocab[{v_idx}]: 字段 `{k}` 必须是非空字符串")

        anchors = unit.get("grammarAnchors", [])
        if not isinstance(anchors, list) or len(anchors) == 0:
            errors.append(f"{prefix} ({unit_id}): `grammarAnchors` 必须是非空数组")
        else:
            for g_idx, item in enumerate(anchors):
                if not isinstance(item, dict):
                    errors.append(f"{prefix} ({unit_id}) grammarAnchors[{g_idx}]: 必须是对象")
                    continue
                for k in REQUIRED_GRAMMAR_KEYS:
                    if not isinstance(item.get(k), str) or not item[k].strip():
                        errors.append(f"{prefix} ({unit_id}) grammarAnchors[{g_idx}]: 字段 `{k}` 必须是非空字符串")

        quizzes = unit.get("quizzes", [])
        if not isinstance(quizzes, list) or len(quizzes) == 0:
            errors.append(f"{prefix} ({unit_id}): `quizzes` 必须是非空数组")
        else:
            for q_idx, quiz in enumerate(quizzes):
                q_prefix = f"{prefix} ({unit_id}) quizzes[{q_idx}]"
                if not isinstance(quiz, dict):
                    errors.append(f"{q_prefix}: 必须是对象")
                    continue
                for k in REQUIRED_QUIZ_KEYS:
                    if k not in quiz:
                        errors.append(f"{q_prefix}: 缺少字段 `{k}`")

                qid = quiz.get("id")
                if not isinstance(qid, str) or not qid.strip():
                    errors.append(f"{q_prefix}: `id` 必须是非空字符串")
                elif qid in seen_quiz_ids:
                    errors.append(f"{q_prefix}: 重复的题目 id `{qid}`")
                else:
                    seen_quiz_ids.add(qid)

                if quiz.get("type") != "mcq":
                    errors.append(f"{q_prefix} ({qid}): `type` 目前必须为 `mcq`")

                options = quiz.get("options")
                if not isinstance(options, list) or len(options) != 4 or not all(isinstance(o, str) and o.strip() for o in options):
                    errors.append(f"{q_prefix} ({qid}): `options` 必须是长度为 4 的非空字符串数组")

                ans = quiz.get("answerIndex")
                if not isinstance(ans, int) or isinstance(ans, bool) or not (0 <= ans <= 3):
                    errors.append(f"{q_prefix} ({qid}): `answerIndex` 必须是 0–3 的整数")

                for text_key in ("stem", "hint"):
                    if not isinstance(quiz.get(text_key), str) or not quiz[text_key].strip():
                        errors.append(f"{q_prefix} ({qid}): `{text_key}` 必须是非空字符串")

                analysis = quiz.get("analysis")
                if not isinstance(analysis, dict):
                    errors.append(f"{q_prefix} ({qid}): `analysis` 必须是对象")
                else:
                    for ak in REQUIRED_ANALYSIS_KEYS:
                        if not isinstance(analysis.get(ak), str) or not analysis[ak].strip():
                            errors.append(f"{q_prefix} ({qid}): `analysis.{ak}` 必须是非空字符串")

    return errors


def main() -> int:
    root = Path(__file__).resolve().parent.parent
    data_dir = root / "data"

    if len(sys.argv) > 1:
        targets = [Path(arg).resolve() for arg in sys.argv[1:]]
    else:
        targets = sorted(
            p for p in data_dir.glob("stage*.json") if p.is_file()
        )

    if not targets:
        print("未找到任何 stage*.json 数据文件。")
        return 1

    all_errors: list[str] = []
    for path in targets:
        errs = validate_stage_file(path)
        if errs:
            all_errors.extend(errs)
        else:
            data = json.loads(path.read_text(encoding="utf-8"))
            unit_count = len(data["units"])
            quiz_count = sum(len(u["quizzes"]) for u in data["units"])
            vocab_count = sum(len(u["vocab"]) for u in data["units"])
            print(f"[PASS] {path.name}: {unit_count} 单元 | {vocab_count} 核心词 | {quiz_count} 随堂测")

    if all_errors:
        print("\n[FAIL] 校验发现以下问题：")
        for err in all_errors:
            print(f"  - {err}")
        return 1

    print("\n所有阶段数据校验通过。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
