import io

import numpy as np
import pytest
from PIL import Image

from nph_backend.services.classifier import rule_based_assessment
from nph_backend.services.dicom_io import load_image
from nph_backend.services.features import compute_features
from nph_backend.services.segmentation import segment
from tests.phantoms import axial_ct_phantom, coronal_ct_phantom


@pytest.mark.parametrize("evans", [0.26, 0.34, 0.40])
def test_evans_index_from_axial_ct(evans):
    img = axial_ct_phantom(evans=evans)
    seg = segment(img, "ct")
    assert seg.engine == "classical"
    assert seg.ventricles.sum() > 100
    f = compute_features(seg, "axial", None)
    assert f.evans_index is not None
    assert abs(f.evans_index - evans) < 0.05, f.to_dict()


def test_callosal_angle_and_desh_from_coronal_ct():
    img = coronal_ct_phantom(callosal_angle=70, desh=True)
    seg = segment(img, "ct")
    f = compute_features(seg, "coronal", None)
    assert f.callosal_angle_deg is not None
    assert abs(f.callosal_angle_deg - 70) < 12, f.to_dict()
    assert f.desh_ratio is not None and f.desh_ratio > 1.0
    wide = coronal_ct_phantom(callosal_angle=110, desh=False)
    f2 = compute_features(segment(wide, "ct"), "coronal", None)
    assert f2.callosal_angle_deg is not None and f2.callosal_angle_deg > 95
    assert f2.desh_ratio is not None and f2.desh_ratio < f.desh_ratio


def test_rule_based_probability_monotonic():
    low = rule_based_assessment({"evans_index": 0.25, "callosal_angle_deg": 110, "desh_ratio": 0.8})
    high = rule_based_assessment({"evans_index": 0.38, "callosal_angle_deg": 65, "desh_ratio": 2.5,
                                  "ventricle_brain_ratio": 0.18})
    assert low.probability < 0.25
    assert high.probability > 0.85
    assert high.category.startswith("high")
    only_axial = rule_based_assessment({"evans_index": 0.31})
    assert 0.2 < only_axial.probability < 0.6
    assert any("coronal" in c for c in only_axial.caveats)


def test_load_png_and_dicom_roundtrip(tmp_path):
    arr = (np.random.default_rng(0).random((64, 80)) * 255).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(arr).save(buf, format="PNG")
    img = load_image(buf.getvalue(), "x.png")
    assert img.shape == (64, 80) and not img.is_dicom
    # minimal DICOM written with pydicom
    import pydicom
    from pydicom.dataset import FileDataset, FileMetaDataset
    from pydicom.uid import ExplicitVRLittleEndian

    meta = FileMetaDataset()
    meta.TransferSyntaxUID = ExplicitVRLittleEndian
    meta.MediaStorageSOPClassUID = pydicom.uid.CTImageStorage
    meta.MediaStorageSOPInstanceUID = pydicom.uid.generate_uid()
    ds = FileDataset("t.dcm", {}, file_meta=meta, preamble=b"\0" * 128)
    ds.Modality = "CT"
    ds.Rows, ds.Columns = 64, 80
    ds.PixelSpacing = [0.5, 0.5]
    ds.ImageOrientationPatient = [1, 0, 0, 0, 1, 0]
    ds.BitsAllocated, ds.BitsStored, ds.HighBit = 16, 16, 15
    ds.PixelRepresentation = 1
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = "MONOCHROME2"
    ds.RescaleIntercept, ds.RescaleSlope = -1024, 1
    ds.PixelData = (arr.astype(np.int16) + 1000).tobytes()
    out = io.BytesIO()
    ds.save_as(out, write_like_original=False)
    img2 = load_image(out.getvalue(), "t.dcm")
    assert img2.is_dicom and img2.sequence_hint == "ct" and img2.orientation == "axial"
    assert img2.pixel_spacing_mm == (0.5, 0.5)
    assert abs(float(img2.pixels[0, 0]) - (int(arr[0, 0]) + 1000 - 1024)) < 1e-3
