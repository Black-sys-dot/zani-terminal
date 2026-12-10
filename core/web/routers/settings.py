"""Project-level settings endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from core.platform.agents_store import load_settings, save_settings
from core.web.deps import get_project
from core.web.schemas import SettingsOut, SettingsUpdate

router = APIRouter(prefix="/api/settings", tags=["settings"])


def _settings_out(project: str) -> SettingsOut:
    settings = load_settings(project)
    return SettingsOut(global_cwd=settings.global_cwd, project_path=project)


@router.get("", response_model=SettingsOut)
def get_settings(project: str = Depends(get_project)):
    return _settings_out(project)


@router.patch("", response_model=SettingsOut)
def patch_settings(body: SettingsUpdate, project: str = Depends(get_project)):
    if body.global_cwd is not None:
        settings = load_settings(project)
        settings.global_cwd = body.global_cwd
        save_settings(project, settings)
    return _settings_out(project)
