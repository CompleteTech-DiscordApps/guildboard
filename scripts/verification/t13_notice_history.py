"""Match stable compatibility notices to later breaking surface changes.

Entries are consumed in the order supplied. This module intentionally does not
sort versions or implement SemVer precedence.
"""

from collections import defaultdict


def _minor(version):
    """Return the numeric major/minor pair for an explicitly ordered entry."""
    try:
        major, minor, _patch = version.split(".", 2)
        return int(major), int(minor)
    except (AttributeError, TypeError, ValueError):
        return None


def analyze(entries):
    """Return findings and distinct prerelease disclosures for release entries."""
    findings = []
    prerelease_disclosures = []
    notices = defaultdict(list)
    id_history = {}

    for entry in entries:
        version = entry.get("version", "")
        channel = entry.get("channel", "stable")
        release_type = entry.get("releaseType", "")
        surfaces = entry.get("surfaces", [])
        for surface in surfaces:
            surface_id = surface.get("id", "")
            for notice in surface.get("notices", []):
                feature_id = notice.get("id", "")
                record = {
                    "version": version,
                    "surface": surface_id,
                    "id": feature_id,
                    "name": notice.get("name", ""),
                    "notice": notice,
                    "releaseType": release_type,
                }
                key = (surface_id, feature_id)
                identity = (notice.get("name", ""), notice.get("kind", ""))
                prior = id_history.get(key)
                if prior is not None and prior != identity:
                    findings.append({
                        "code": "conflicting-identifier-history",
                        "version": version,
                        "surface": surface_id,
                        "id": feature_id,
                        "previous": {"name": prior[0], "kind": prior[1]},
                        "current": {"name": identity[0], "kind": identity[1]},
                    })
                else:
                    id_history[key] = identity

                if channel == "prerelease":
                    prerelease_disclosures.append({
                        "version": version,
                        "surface": surface_id,
                        "id": feature_id,
                        "name": notice.get("name", ""),
                        "mayChange": bool(notice.get("mayChange")),
                        "upgradePath": bool(notice.get("upgradePath")),
                        "incompatibilityDisclosed": bool(notice.get("incompatibilityDisclosed")),
                    })
                    if (_minor(version) and _minor(version)[0] == 0
                            and not (notice.get("mayChange") and
                                     (notice.get("upgradePath") or
                                      notice.get("incompatibilityDisclosed")))):
                        findings.append({
                            "code": "incomplete-pre1-disclosure",
                            "version": version,
                            "surface": surface_id,
                            "id": feature_id,
                            "name": notice.get("name", ""),
                        })
                elif channel == "stable":
                    notices[key].append(record)

            if channel != "stable":
                continue
            for change in surface.get("changes", []):
                if change.get("kind") != "remove":
                    continue
                feature_id = change.get("id", "")
                key = (surface_id, feature_id)
                candidates = [notice for notice in notices.get(key, [])
                              if notice["version"] != version
                              and notice["releaseType"] == "minor"
                              and notice["notice"].get("kind") == "deprecated"]
                if not candidates:
                    findings.append({
                        "code": "unmatched-removal",
                        "version": version,
                        "surface": surface_id,
                        "id": feature_id,
                        "name": change.get("name", ""),
                    })
                    continue
                notice = candidates[-1]
                notice_data = notice["notice"]
                affected = [notice["version"], version]
                for field, code in (("replacement", "missing-replacement"),
                                    ("migration", "missing-migration"),
                                    ("recovery", "missing-recovery")):
                    if not notice_data.get(field):
                        findings.append({
                            "code": code,
                            "version": version,
                            "surface": surface_id,
                            "id": feature_id,
                            "affectedVersions": affected,
                        })

    return {"findings": findings, "prereleaseDisclosures": prerelease_disclosures}
