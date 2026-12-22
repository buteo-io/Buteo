# Buteo

Self-hosted, privacy-first travel log: a device's track becomes **Trips** with **Places**, **Overnight spots** and photos, shareable through delayed, blurred **Share links**.

## Language

**Trip**:
A bounded period of one device's track, with a start and an optional end.

**Place**:
A user-visible point of interest on a **Trip**, with a name and attached photos, videos or audio.
_Avoid_: marker, POI (the map pin is just how a Place is drawn)

**Overnight spot**:
A location where the device stayed overnight, detected automatically from the track.
_Avoid_: camp, stay

**Share link**:
A public view of a **Trip** that shows the track and selected **Places** and **Overnight spots** with a time delay and reduced location precision.

**Town**:
The nearest named settlement to a **Place**, used only to name it.
_Avoid_: city, locality

**Capture time**:
The moment a photo or video was taken, as an absolute point in time; decides when it becomes visible through a **Share link**.
_Avoid_: upload time, photo date

**Default name**:
The name a **Place** gets when it is created from photos: its **Town** and the local date of the **Capture time**, or just that date when no **Town** is near.
