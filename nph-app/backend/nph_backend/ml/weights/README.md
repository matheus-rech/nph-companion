# Model weights

This folder is empty on purpose. The API works without weights (classical
segmentation + evidence based rule score). Drop trained files here to switch on
the learned engines:

| file | produced by | effect |
| --- | --- | --- |
| `unet_ventricles.pt` | `python -m nph_backend.ml.train_segmentation` | U-Net brain/ventricle masks replace the classical segmentation |
| `nph_classifier.joblib` | `python -m nph_backend.ml.train_classifier` | learned probability replaces the rule score (the rule score is still reported) |

Public starting points for training data and reference pipelines:

* UCSB-VRL/NPH_Prediction (CT, U-Net + volumetric ratios) - https://github.com/UCSB-VRL/NPH_Prediction
* andypotatohy/hydroDetector (MRI, tissue maps + DNN, GPL-3, non commercial) - https://github.com/andypotatohy/hydroDetector
* rongz2227-ux/hydrocephalus-mri-segmentation (3D lateral ventricle segmentation) - https://github.com/rongz2227-ux/hydrocephalus-mri-segmentation
* 0rC0/VentriclesCNN (nnU-Net / VParNet ventricle segmentation) - https://github.com/0rC0/VentriclesCNN
* OASIS-3 / ADNI FreeSurfer labels for MRI ventricle masks; CQ500 for CT.

Never commit patient data to this repository.
