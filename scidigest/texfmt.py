"""Turn the bits of LaTeX and HTML that journals put in titles into plain readable text.

Paper titles from publishers often contain inline maths such as ``$^{229}\\mathrm{Th}$`` or
``${\\mathrm{Nb}}_{3}\\mathrm{Sn}$``, and some citations carry ``<sup>‡</sup>``. Readers should see
``²²⁹Th``, ``Nb₃Sn`` and ``‡``. This handles the common cases with Unicode (superscripts, subscripts,
Greek letters, common symbols). Anything it can't express is shown without the LaTeX markup rather than raw.
"""
from __future__ import annotations

import re

SUP = dict(zip("0123456789+-=()niaeoxhjklmprstuvwy", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱᵃᵉᵒˣʰʲᵏˡᵐᵖʳˢᵗᵘᵛʷʸ"))
SUB = dict(zip("0123456789+-=()aeoxhklmnpst", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₒₓₕₖₗₘₙₚₛₜ"))
SYMBOLS = {
    "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ε", "varepsilon": "ε", "zeta": "ζ",
    "eta": "η", "theta": "θ", "vartheta": "ϑ", "iota": "ι", "kappa": "κ", "lambda": "λ", "mu": "μ", "nu": "ν",
    "xi": "ξ", "pi": "π", "rho": "ρ", "sigma": "σ", "tau": "τ", "upsilon": "υ", "phi": "φ", "varphi": "φ",
    "chi": "χ", "psi": "ψ", "omega": "ω", "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Xi": "Ξ",
    "Pi": "Π", "Sigma": "Σ", "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω",
    "ge": "≥", "geq": "≥", "le": "≤", "leq": "≤", "neq": "≠", "ne": "≠", "approx": "≈", "sim": "~", "simeq": "≃",
    "times": "×", "cdot": "·", "pm": "±", "mp": "∓", "to": "→", "rightarrow": "→", "leftarrow": "←",
    "infty": "∞", "partial": "∂", "nabla": "∇", "sqrt": "√", "propto": "∝", "degree": "°", "circ": "°",
    "ell": "ℓ", "hbar": "ħ", "AA": "Å", "langle": "⟨", "rangle": "⟩", "dagger": "†", "ddagger": "‡",
    "prime": "′", "in": "∈", "sum": "∑", "int": "∫", "lt": "<", "gt": ">",
}
TEXT_CMDS = r"(?:mathrm|textrm|text|mathbf|textbf|mathit|textit|mathsf|mathcal|mathbb|operatorname|rm|bf|it|mathrm\*)"


def _script(body: str, table: dict) -> str:
    """Superscript/subscript if every character has a Unicode form, else '^(…)'-free plain text."""
    if body and all(ch in table for ch in body):
        return "".join(table[ch] for ch in body)
    return body


def _math(m: str) -> str:
    s = m
    s = re.sub(r"\\(?:,|;|:|!| |quad|qquad)", lambda x: "" if x.group(0) == "\\!" else " ", s)
    for _ in range(3):                                         # nested text commands
        s = re.sub(r"\\" + TEXT_CMDS + r"\s*\{([^{}]*)\}", r"\1", s)
    s = re.sub(r"\\([A-Za-z]+)", lambda x: SYMBOLS.get(x.group(1), x.group(1)), s)
    for _ in range(3):
        s = re.sub(r"\{([^{}]*)\}(?![\^_]?\{)", r"\1", s) if not re.search(r"[\^_]\{[^{}]*\}", s) else s
        s = re.sub(r"\^\{([^{}]*)\}", lambda x: _script(x.group(1).replace(" ", ""), SUP), s)
        s = re.sub(r"_\{([^{}]*)\}", lambda x: _script(x.group(1).replace(" ", ""), SUB), s)
    s = re.sub(r"\^(\w|[+-])", lambda x: _script(x.group(1), SUP), s)
    s = re.sub(r"_(\w)", lambda x: _script(x.group(1), SUB), s)
    s = s.replace("{", "").replace("}", "").replace("\\", "")
    return re.sub(r"\s{2,}", " ", s).strip()


def tex_to_text(text: str | None) -> str:
    if not text:
        return text or ""
    s = str(text)
    if "<" in s:
        s = re.sub(r"<sup>(.*?)</sup>", lambda x: _script(x.group(1), SUP) if all(c in SUP for c in x.group(1)) else x.group(1), s, flags=re.I | re.S)
        s = re.sub(r"<sub>(.*?)</sub>", lambda x: _script(x.group(1), SUB), s, flags=re.I | re.S)
        s = re.sub(r"</?(?:i|b|em|strong|scp|span|mml:[a-z]+|math|inline-formula)[^>]*>", "", s, flags=re.I)
    if "$" in s:
        # Only $…$ that looks like maths: no space just inside the dollars ("costs $5 and $10" stays as it is)
        s = re.sub(r"\$\$?([^$\s](?:[^$]{0,198}[^$\s])?)\$\$?",
                   lambda x: _math(x.group(1)) if (re.search(r"[\\^_{]", x.group(1)) or " " not in x.group(1)) else x.group(0), s)
    elif "\\" in s:
        s = re.sub(r"\\(?:" + TEXT_CMDS[3:-1] + r")\s*\{([^{}]*)\}", r"\1", s)
    return s
