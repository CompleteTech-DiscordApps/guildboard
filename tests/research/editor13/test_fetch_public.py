"""Expose the fetch_public retry and integrity tests to editor13 workflow discovery."""
import importlib.util
import pathlib

SUITE = pathlib.Path(__file__).resolve().parents[1] / 'test_fetch_public.py'


def load_tests(loader, standard_tests, pattern):
    spec = importlib.util.spec_from_file_location('test_fetch_public', SUITE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return loader.loadTestsFromModule(module)
